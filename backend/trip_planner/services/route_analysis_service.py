import math
from dataclasses import dataclass

from ..constants import (
    DISPLAY_GEOMETRY_TOLERANCE_METERS,
    RISK_DISTANCE_TOLERANCE_METERS,
    RISK_HIGH,
    RISK_LEVELS,
    RISK_NO_TRAVEL,
    RISK_SCORES,
    RISK_SEVERE,
    RISK_UNAVAILABLE,
)
from ..utils.geometry import simplify_line, to_geojson_linestring
from ..utils.units import meters_to_miles
from .risk_engine import COMPLETE, max_level, score_of

STATUS_COMPLETE = "complete"
STATUS_PARTIAL = "partial"
STATUS_UNAVAILABLE = "unavailable"

NO_TRAVEL = "no_travel"
INCOMPLETE_WEATHER = "incomplete_weather"
INCOMPLETE_RISK_ANALYSIS = "incomplete_risk_analysis"
INVALID_ROUTE_DATA = "invalid_route_data"
EXCLUSION_REASON_TEXT = {
    NO_TRAVEL: "No Travel conditions",
    INCOMPLETE_WEATHER: "incomplete weather forecasts",
    INCOMPLETE_RISK_ANALYSIS: "incomplete risk analysis",
    INVALID_ROUTE_DATA: "invalid route data",
}

_MILES_DECIMALS = 3
_AVERAGE_DECIMALS = 4


@dataclass(frozen=True)
class RouteRiskMetrics:
    route_id: str
    index: int
    label: str
    eligible: bool
    ineligibility_reasons: tuple[str, ...]
    severe_meters: float | None
    high_meters: float | None
    average_risk: float | None
    duration_seconds: float | None


def segment_level(start_level, end_level):
    if RISK_NO_TRAVEL in (start_level, end_level):
        return RISK_NO_TRAVEL
    if start_level not in RISK_SCORES or end_level not in RISK_SCORES:
        return RISK_UNAVAILABLE
    return max_level((start_level, end_level))


def analyze_route(route, profile, *, distance_meters, duration_seconds, index, label):
    reasons = []
    route_valid = _positive(distance_meters) and _positive(duration_seconds)
    if not route_valid:
        reasons.append(INVALID_ROUTE_DATA)
    checkpoints = route.get("checkpoints") or []
    segments, segments_valid = _segments(route, checkpoints, profile, distance_meters if route_valid else None)
    if route.get("checkpoint_analysis_status") != "complete" or not segments_valid:
        reasons.append(INCOMPLETE_RISK_ANALYSIS)

    total_m = distance_meters if route_valid else sum(segment["_meters"] for segment in segments)
    meters = dict.fromkeys(RISK_LEVELS, 0.0)
    weighted = unassessed_m = 0.0
    for segment in segments:
        if segment["level"] in meters:
            meters[segment["level"]] += segment["_meters"]
            weighted += segment["score"] * segment["_meters"]
        else:
            unassessed_m += segment["_meters"]
    assessed_m = sum(meters.values())
    if not segments_valid:
        unassessed_m = total_m

    risks = [checkpoint.get("risk") or {} for checkpoint in checkpoints]
    weather_missing = any(risk.get("missing_fields") for risk in risks) or (
        checkpoints and route.get("weather_analysis_status") != "complete"
    )
    risk_incomplete = any(risk.get("status") != COMPLETE for risk in risks)
    if weather_missing:
        reasons.append(INCOMPLETE_WEATHER)
    elif risk_incomplete and INCOMPLETE_RISK_ANALYSIS not in reasons:
        reasons.append(INCOMPLETE_RISK_ANALYSIS)
    no_travel_checkpoints = sum(1 for risk in risks if risk.get("level") == RISK_NO_TRAVEL)
    no_travel_segments = sum(1 for segment in segments if segment["level"] == RISK_NO_TRAVEL)
    has_no_travel = bool(no_travel_checkpoints or no_travel_segments)
    if has_no_travel:
        reasons.insert(0, NO_TRAVEL)

    complete = segments_valid and bool(segments) and not risk_incomplete and unassessed_m == 0.0 and route_valid
    if not complete and assessed_m > 0:
        status = STATUS_PARTIAL
    elif complete:
        status = STATUS_COMPLETE
    else:
        status = STATUS_UNAVAILABLE
    evaluated_average = weighted / assessed_m if assessed_m > 0 else None
    average = evaluated_average if complete else None
    eligible = complete and not reasons
    top = max_level(risk.get("level") for risk in risks)

    summary = {
        "status": status,
        "eligible": eligible,
        "ineligibility_reasons": reasons,
        "total_distance_miles": _miles(total_m),
        "assessed_miles": _miles(assessed_m),
        "unassessed_miles": _miles(unassessed_m),
        "risk_coverage_percent": round(assessed_m / total_m * 100, 1) if total_m else 0.0,
        "risk_miles": {level: _miles(value) for level, value in meters.items()},
        "average_risk": _round(average, _AVERAGE_DECIMALS),
        "evaluated_average_risk": _round(evaluated_average, _AVERAGE_DECIMALS),
        "max_risk": top,
        "max_risk_score": score_of(top),
        "checkpoint_count": len(checkpoints),
        "evaluated_checkpoint_count": sum(1 for risk in risks if risk.get("status") == COMPLETE),
        "incomplete_checkpoint_count": sum(1 for risk in risks if risk.get("status") != COMPLETE),
        "unknown_checkpoint_count": sum(1 for risk in risks if risk.get("level") == RISK_UNAVAILABLE),
        "no_travel_checkpoint_count": no_travel_checkpoints,
        "segment_count": len(segments),
        "no_travel_segment_count": no_travel_segments,
        "has_no_travel_conditions": has_no_travel,
    }
    metrics = RouteRiskMetrics(
        route_id=route["id"],
        index=index,
        label=label,
        eligible=eligible,
        ineligibility_reasons=tuple(reasons),
        severe_meters=meters[RISK_SEVERE] if complete else None,
        high_meters=meters[RISK_HIGH] if complete else None,
        average_risk=average,
        duration_seconds=duration_seconds if route_valid else None,
    )
    for segment in segments:
        del segment["_meters"]
    return segments, summary, metrics


def route_status_for_trip(statuses):
    statuses = set(statuses)
    if statuses == {STATUS_COMPLETE}:
        return STATUS_COMPLETE
    if not statuses or statuses <= {STATUS_UNAVAILABLE}:
        return STATUS_UNAVAILABLE
    return STATUS_PARTIAL


def _segments(route, checkpoints, profile, total_meters):
    intervals = route.get("checkpoint_intervals") or []
    if not checkpoints:
        return [], False
    by_id = {}
    for position, checkpoint in enumerate(checkpoints):
        if checkpoint.get("id") in by_id:
            return [], False
        by_id[checkpoint.get("id")] = position
    if len(intervals) != len(checkpoints) - 1:
        return [], False
    segments = []
    for number, interval in enumerate(intervals, start=1):
        start = by_id.get(interval.get("from_checkpoint_id"))
        end = by_id.get(interval.get("to_checkpoint_id"))
        meters = interval.get("distance_meters")
        if start is None or end is None or end != start + 1 or start != number - 1:
            return [], False
        if not _finite(meters) or meters < 0:
            return [], False
        first, second = checkpoints[start], checkpoints[end]
        level = segment_level((first.get("risk") or {}).get("level"), (second.get("risk") or {}).get("level"))
        start_m = first.get("distance_from_start_meters")
        if not _finite(start_m):
            return [], False
        segments.append(
            {
                "id": f"{route['id']}-segment-{number}",
                "from_checkpoint_id": first["id"],
                "to_checkpoint_id": second["id"],
                "start_miles": _miles(start_m),
                "end_miles": _miles(start_m + meters),
                "distance_miles": _miles(meters),
                "level": level,
                "score": score_of(level),
                "analysis_complete": all(
                    (checkpoint.get("risk") or {}).get("status") == COMPLETE for checkpoint in (first, second)
                ),
                "geometry": _segment_geometry(profile, first, second),
                "_meters": meters,
            }
        )
    covered = sum(segment["_meters"] for segment in segments)
    if total_meters is not None and abs(covered - total_meters) > RISK_DISTANCE_TOLERANCE_METERS:
        return [], False
    return segments, True


def _segment_geometry(profile, first, second):
    coordinates = getattr(profile, "coordinates", None)
    start_edge, end_edge = first.get("geometry_edge_index"), second.get("geometry_edge_index")
    if (
        not coordinates
        or not isinstance(start_edge, int)
        or not isinstance(end_edge, int)
        or not 0 <= start_edge <= end_edge <= len(coordinates) - 2
    ):
        return None
    points = [(first["latitude"], first["longitude"])]
    points.extend(coordinates[start_edge + 1 : end_edge + 1])
    points.append((second["latitude"], second["longitude"]))
    line = [points[0]]
    for point in points[1:]:
        if point != line[-1]:
            line.append(point)
    if len(line) < 2:
        line.append(line[0])
    return to_geojson_linestring(simplify_line(line, DISPLAY_GEOMETRY_TOLERANCE_METERS))


def _finite(value):
    return not isinstance(value, bool) and isinstance(value, int | float) and math.isfinite(value)


def _positive(value):
    return _finite(value) and value > 0


def _miles(meters):
    return round(meters_to_miles(meters), _MILES_DECIMALS)


def _round(value, decimals):
    return None if value is None else round(value, decimals)
