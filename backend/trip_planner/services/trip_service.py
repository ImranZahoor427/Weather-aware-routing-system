import logging
from datetime import UTC, timedelta

from ..constants import (
    DISPLAY_GEOMETRY_TOLERANCE_METERS,
    ORS_ATTRIBUTION,
    REQUESTED_ROUTE_COUNT,
    RISK_NO_TRAVEL,
    RISK_RULES_VERSION,
    ROUTING_PROFILE,
)
from ..domain import TravelProfile
from ..exceptions import RouteAnalysisError
from ..utils.datetime_utils import to_utc_iso, utc_now
from ..utils.geometry import simplify_line, to_geojson_linestring
from ..utils.units import meters_to_miles
from .checkpoint_service import generate_checkpoints
from .eta_service import build_travel_profile
from .recommendation_engine import recommend
from .risk_engine import RiskEngine
from .route_analysis_service import STATUS_COMPLETE, analyze_route, route_status_for_trip
from .route_store import RouteSetStore
from .routing_service import RoutingService
from .weather_service import WeatherService

logger = logging.getLogger(__name__)

NOT_EVALUATED = "not_evaluated"


class TripPlannerService:
    def __init__(
        self,
        routing: RoutingService | None = None,
        weather: WeatherService | None = None,
        route_store: RouteSetStore | None = None,
    ):
        self.routing = routing or RoutingService()
        self.weather = weather or WeatherService()
        self.route_store = route_store or RouteSetStore()

    def plan(self, data) -> dict:
        result = self.routing.get_truck_routes(data["origin"], data["destination"])
        departure_utc = data["departure_time_utc"]
        interval = data["sampling_interval_miles"]
        load = data["load_weight_lbs"]
        route_ids = [_route_id(position) for position in range(len(result.routes))]
        analyses = [_analyze(route_id, route) for route_id, route in zip(route_ids, result.routes, strict=True)]
        facts = [_route_facts(position, route) for position, route in enumerate(result.routes)]
        route_set = self.route_store.store(list(zip(route_ids, analyses, facts, strict=True)), departure_utc, load)
        routes = [
            _serialize_route(position, route, departure_utc)
            | checkpoint_fields(route_ids[position], analyses[position], interval, departure_utc)
            for position, route in enumerate(result.routes)
        ]
        weather, weather_warnings = self.weather.attach_weather(routes)
        risk, risk_warnings = attach_risk(routes, analyses, facts, load)
        return {
            "trip": _trip_snapshot(data),
            "route_set": route_set,
            "requested_route_count": REQUESTED_ROUTE_COUNT,
            "route_count": len(routes),
            "routes": routes,
            "routing": {
                "provider": "openrouteservice (HeiGIT)",
                "profile": ROUTING_PROFILE,
                "strategy": result.strategy,
                "vehicle_profile": "provider_default",
                "departure_time_used_by_provider": False,
                "attribution": ORS_ATTRIBUTION,
            },
            "weather": weather,
            "weather_analysis_status": weather["status"],
            **risk,
            "warnings": _warnings(result, routes) + weather_warnings + risk_warnings,
            "generated_at": to_utc_iso(utc_now()),
        }

    def recalculate(
        self, route_set_id, interval, departure_utc=None, load_weight_lbs=None, refresh_weather=False
    ) -> dict:
        stored = self.route_store.load(route_set_id)
        departure = departure_utc or stored.departure_utc
        load = stored.load_weight_lbs if load_weight_lbs is None else load_weight_lbs
        analyses = [_restore(analysis) for _route_id, analysis, _facts in stored.routes]
        facts = [route_facts for _route_id, _analysis, route_facts in stored.routes]
        routes = [
            {"id": route_id} | checkpoint_fields(route_id, analysis, interval, departure)
            for (route_id, _stored, _facts), analysis in zip(stored.routes, analyses, strict=True)
        ]
        refresh = refresh_weather and self.weather.claim_refresh("checkpoints", route_set_id)
        weather, warnings = self.weather.attach_weather(routes, refresh=refresh)
        risk, risk_warnings = attach_risk(routes, analyses, facts, load)
        return {
            "sampling_interval_miles": interval,
            "departure_time_utc": to_utc_iso(departure),
            "load_weight_lbs": load,
            "routes": routes,
            "weather": weather,
            "weather_analysis_status": weather["status"],
            **risk,
            "warnings": warnings + risk_warnings,
        }


def attach_risk(routes, analyses, facts, load_weight_lbs):
    metrics = []
    for route, analysis, route_facts in zip(routes, analyses, facts, strict=True):
        profile = analysis if isinstance(analysis, TravelProfile) else None
        try:
            risk_engine = RiskEngine(load_weight_lbs)
            for checkpoint in route["checkpoints"]:
                checkpoint["risk"] = risk_engine.evaluate_checkpoint(checkpoint.get("weather"))
            segments, summary, route_metrics = analyze_route(route, profile, **route_facts)
        except (ValueError, ArithmeticError, KeyError, TypeError):
            logger.exception("route=%s risk analysis failed", route["id"])
            for checkpoint in route["checkpoints"]:
                checkpoint.pop("risk", None)
            failed = {"id": route["id"], "checkpoints": [], "checkpoint_intervals": []}
            segments, summary, route_metrics = analyze_route(failed, None, **route_facts)
        route["risk_analysis_status"] = summary["status"]
        route["risk_summary"] = summary
        route["risk_segments"] = segments
        metrics.append(route_metrics)
    block = {
        "risk_analysis_status": route_status_for_trip(route["risk_analysis_status"] for route in routes),
        "recommendation": recommend(metrics),
        "risk_rules": {"version": RISK_RULES_VERSION, "load_weight_lbs": load_weight_lbs},
    }
    return block, _risk_warnings(routes)


def _trip_snapshot(data):
    departure = data["departure_time"]
    return {
        "origin": dict(data["origin"]),
        "destination": dict(data["destination"]),
        "departure_time": departure.isoformat(),
        "departure_time_utc": to_utc_iso(departure),
        "load_weight_lbs": data["load_weight_lbs"],
        "sampling_interval_miles": data["sampling_interval_miles"],
    }


def _risk_warnings(routes):
    warnings = []
    no_travel = [route for route in routes if route["risk_summary"]["has_no_travel_conditions"]]
    if no_travel:
        warnings.append(
            {
                "code": "NO_TRAVEL_CONDITIONS",
                "message": "Forecast conditions at some checkpoints meet the No Travel rules. "
                "Those routes are not recommended.",
                "details": {
                    "route_ids": [route["id"] for route in no_travel],
                    "checkpoint_count": sum(
                        1
                        for route in no_travel
                        for checkpoint in route["checkpoints"]
                        if (checkpoint.get("risk") or {}).get("level") == RISK_NO_TRAVEL
                    ),
                },
            }
        )
    incomplete = [route["id"] for route in routes if route["risk_analysis_status"] != STATUS_COMPLETE]
    if incomplete:
        warnings.append(
            {
                "code": "RISK_ANALYSIS_INCOMPLETE",
                "message": "Risk could not be fully evaluated for some routes (missing weather or route data). "
                "They are not recommended.",
                "details": {"route_ids": incomplete},
            }
        )
    return warnings


def _route_facts(position, route):
    return {
        "index": position,
        "label": f"Route {position + 1}",
        "distance_meters": route.distance_meters,
        "duration_seconds": route.duration_seconds,
    }


def _route_id(position):
    return f"route-{position + 1}"


def _analyze(route_id, route):
    try:
        return build_travel_profile(route)
    except RouteAnalysisError as error:
        logger.warning("route=%s checkpoint analysis failed: %s", route_id, error.code)
        return error
    except (ValueError, ArithmeticError):
        logger.exception("route=%s checkpoint analysis failed: numerical error", route_id)
        return RouteAnalysisError("NUMERICAL_ERROR", "The route timing could not be calculated.")


def _restore(analysis):
    return analysis if isinstance(analysis, TravelProfile) else RouteAnalysisError(*analysis)


def eta_iso(departure_utc, elapsed_seconds):
    if departure_utc.tzinfo is None or departure_utc.utcoffset() is None:
        raise ValueError("Naive datetimes are not allowed; attach a timezone first.")
    return to_utc_iso(departure_utc.astimezone(UTC) + timedelta(seconds=round(elapsed_seconds)))


def checkpoint_fields(route_id, analysis, interval, departure_utc):
    if isinstance(analysis, TravelProfile):
        try:
            result = generate_checkpoints(analysis, interval)
        except RouteAnalysisError as error:
            logger.warning("route=%s checkpoint generation failed: %s", route_id, error.code)
            analysis = error
    if not isinstance(analysis, TravelProfile):
        return {
            "sampling_interval_miles": interval,
            "checkpoint_analysis_status": "failed",
            "checkpoint_analysis_error": {"code": analysis.code, "message": analysis.message},
            "estimated_arrival_time": None,
            "eta_calculation_method": None,
            "distance_calculation_method": None,
            "checkpoint_count": None,
            "checkpoints": [],
            "checkpoint_intervals": [],
            "weather_analysis_status": NOT_EVALUATED,
        }
    checkpoints = [_serialize_checkpoint(route_id, checkpoint, departure_utc) for checkpoint in result.checkpoints]
    return {
        "sampling_interval_miles": interval,
        "checkpoint_analysis_status": "complete",
        "checkpoint_analysis_error": None,
        "estimated_arrival_time": eta_iso(departure_utc, analysis.total_duration_s),
        "eta_calculation_method": result.eta_method,
        "distance_calculation_method": result.distance_method,
        "checkpoint_count": len(checkpoints),
        "checkpoints": checkpoints,
        "checkpoint_intervals": [
            {
                "from_checkpoint_id": start["id"],
                "to_checkpoint_id": end["id"],
                "distance_meters": round(end_cp.distance_m - start_cp.distance_m, 3),
                "distance_miles": round(meters_to_miles(end_cp.distance_m - start_cp.distance_m), 3),
            }
            for start, end, start_cp, end_cp in zip(
                checkpoints, checkpoints[1:], result.checkpoints, result.checkpoints[1:], strict=False
            )
        ],
        "weather_analysis_status": NOT_EVALUATED,
    }


def _serialize_checkpoint(route_id, checkpoint, departure_utc):
    return {
        "id": f"{route_id}-cp-{checkpoint.index}",
        "route_id": route_id,
        "index": checkpoint.index,
        "type": checkpoint.kind,
        "latitude": round(checkpoint.latitude, 6),
        "longitude": round(checkpoint.longitude, 6),
        "distance_from_start_meters": round(checkpoint.distance_m, 3),
        "distance_from_start_miles": round(meters_to_miles(checkpoint.distance_m), 3),
        "elapsed_seconds": round(checkpoint.elapsed_s, 1),
        "eta": eta_iso(departure_utc, checkpoint.elapsed_s),
        "geometry_edge_index": checkpoint.edge_index,
        "weather_status": NOT_EVALUATED,
    }


def _serialize_route(position, route, departure_utc):
    display = simplify_line(route.coordinates, DISPLAY_GEOMETRY_TOLERANCE_METERS)
    return {
        "id": _route_id(position),
        "index": position,
        "label": _route_facts(position, route)["label"],
        "option": {"id": route.option.id, "label": route.option.label},
        "distance_meters": route.distance_meters,
        "distance_miles": round(meters_to_miles(route.distance_meters), 3),
        "duration_seconds": route.duration_seconds,
        "departure_time": to_utc_iso(departure_utc),
        "arrival_time": eta_iso(departure_utc, route.duration_seconds),
        "geometry": to_geojson_linestring(display),
        "geometry_detail": {
            "display_point_count": len(display),
            "source_point_count": len(route.coordinates),
            "display_tolerance_meters": DISPLAY_GEOMETRY_TOLERANCE_METERS,
        },
        "sections": [
            {
                "index": section.index,
                "distance_meters": section.distance_meters,
                "distance_miles": round(meters_to_miles(section.distance_meters), 3),
                "duration_seconds": section.duration_seconds,
                "timing_span_count": len(section.spans),
            }
            for section in route.sections
        ],
        "provider_notices": [{"code": code, "message": message} for code, message in route.notices],
    }


def _warnings(result, routes):
    warnings = []
    if len(routes) < REQUESTED_ROUTE_COUNT:
        noun = "route was" if len(routes) == 1 else "routes were"
        warnings.append(
            {
                "code": "FEWER_ROUTES_AVAILABLE",
                "message": f"Only {len(routes)} distinct truck {noun} available for this trip, "
                f"not {REQUESTED_ROUTE_COUNT}.",
                "details": {
                    "requested": REQUESTED_ROUTE_COUNT,
                    "available": len(routes),
                    "options_without_route": list(result.unavailable_options),
                },
            }
        )
    if result.location_adjustments:
        warnings.append(
            {
                "code": "LOCATION_ADJUSTED",
                "message": " ".join(
                    f"The {adjustment.waypoint} was matched to the nearest truck road, "
                    f"{round(adjustment.distance_meters)} m from the selected point."
                    for adjustment in result.location_adjustments
                ),
                "details": {"locations": [_adjustment_details(item) for item in result.location_adjustments]},
            }
        )
    if result.duplicates_removed:
        warnings.append(
            {
                "code": "DUPLICATE_ROUTES_REMOVED",
                "message": "Routes that were identical or nearly identical to another route were shown once.",
                "details": {"removed": result.duplicates_removed},
            }
        )
    failed = [route["id"] for route in routes if route["checkpoint_analysis_status"] != "complete"]
    if failed:
        warnings.append(
            {
                "code": "CHECKPOINT_ANALYSIS_FAILED",
                "message": "Checkpoints and arrival times could not be calculated for some routes.",
                "details": {"route_ids": failed},
            }
        )
    flagged = [route["id"] for route in routes if route["provider_notices"]]
    if flagged:
        warnings.append(
            {
                "code": "PROVIDER_ROUTE_NOTICES",
                "message": "The routing provider added notes to some routes (for example restricted or "
                "toll sections). Check local truck regulations before travel.",
                "details": {"route_ids": flagged},
            }
        )
    return warnings



def _adjustment_details(adjustment):
    return {
        "waypoint": adjustment.waypoint,
        "requested": {"latitude": round(adjustment.requested[0], 6), "longitude": round(adjustment.requested[1], 6)},
        "matched": {"latitude": round(adjustment.matched[0], 6), "longitude": round(adjustment.matched[1], 6)},
        "distance_meters": round(adjustment.distance_meters),
        "search_radius_meters": adjustment.search_radius_meters,
    }
