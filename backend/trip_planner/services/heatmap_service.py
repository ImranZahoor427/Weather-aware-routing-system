import logging
import threading
import time
from datetime import timedelta

from django.conf import settings
from django.core.cache import caches

from ..constants import (
    FORECAST_FRAME_COUNT,
    FORECAST_HORIZON_HOURS,
    FORECAST_STEP_HOURS,
    RISK_RULES_VERSION,
    WEATHER_HOURLY_VARIABLES,
    WEATHER_PROVIDER_ID,
    WEATHER_REQUEST_UNITS,
)
from ..domain import TravelProfile
from ..utils.datetime_utils import to_utc_iso, utc_now
from .caching import cache_key
from .corridor_sampling_service import SAMPLING_METHOD, CorridorSamplingError, sample_corridor
from .risk_engine import RiskEngine
from .route_store import RouteSetStore
from .weather_matching_service import (
    AVAILABLE,
    LIMIT_ERROR_CODES,
    OUTSIDE_FORECAST_RANGE,
    PARTIAL,
    RAIN,
    SNOW,
    WIND,
    floor_hour,
    match_checkpoint_weather,
)
from .weather_service import LOCATION_LIMIT_CODE, USAGE_LIMIT_CODE, WeatherService, provider_block

logger = logging.getLogger(__name__)

CACHE_ALIAS = "weather"
DATASET_SCHEMA = 1
COMPLETE = "complete"
PARTIAL_STATUS = "partial"
UNAVAILABLE = "unavailable"
WIND_DECIMALS = 2
RATE_DECIMALS = 4
LAYER_KEYS = (WIND, RAIN, SNOW)
UNITS = {WIND: "mph", RAIN: "in/hr", SNOW: "in/hr"}

_STEP = timedelta(hours=FORECAST_STEP_HOURS)
_flight_guard = threading.Lock()
_flight_locks = {}


def _dataset_key(route_set_id, corridor, reference):
    return cache_key(
        "corridor-forecast",
        settings.OPEN_METEO_BASE_URL,
        {
            "schema": DATASET_SCHEMA,
            "route_set": route_set_id,
            "reference": to_utc_iso(reference),
            "frames": FORECAST_FRAME_COUNT,
            "step_hours": FORECAST_STEP_HOURS,
            "provider": WEATHER_PROVIDER_ID,
            "variables": list(WEATHER_HOURLY_VARIABLES),
            "units": WEATHER_REQUEST_UNITS,
            "half_width": corridor.half_width_miles,
            "spacing": corridor.spacing_miles,
            "max_samples": corridor.max_samples,
            "samples": [(sample.latitude, sample.longitude) for sample in corridor.samples],
        },
    )


def _round(value, decimals):
    return None if value is None else round(value, decimals)


def _sample_state(status):
    if status == AVAILABLE:
        return COMPLETE
    if status == PARTIAL:
        return PARTIAL_STATUS
    return UNAVAILABLE


def _combined_status(statuses):
    if all(status == COMPLETE for status in statuses):
        return COMPLETE
    if all(status == UNAVAILABLE for status in statuses):
        return UNAVAILABLE
    return PARTIAL_STATUS


def _build_response(key, dataset, corridor, valid_times, risk, now, excluded):
    samples = corridor.samples
    load = risk.load_weight_lbs
    layers = {"risk": [], WIND: [], RAIN: [], SNOW: []}
    per_hour = {COMPLETE: [], PARTIAL_STATUS: [], UNAVAILABLE: []}
    frame_status = []
    sample_states = [set() for _ in samples]
    outside = 0
    for row in dataset["frames"]:
        risk_row, wind_row, rain_row, snow_row, states = [], [], [], [], []
        for position, (wind, rain, snow, status) in enumerate(row):
            _level, score, _status = risk.classify_conditions({WIND: wind, RAIN: rain, SNOW: snow})
            risk_row.append(score)
            wind_row.append(_round(wind, WIND_DECIMALS))
            rain_row.append(_round(rain, RATE_DECIMALS))
            snow_row.append(_round(snow, RATE_DECIMALS))
            state = _sample_state(status)
            states.append(state)
            sample_states[position].add(state)
            outside += status == OUTSIDE_FORECAST_RANGE
        for name, values in (("risk", risk_row), (WIND, wind_row), (RAIN, rain_row), (SNOW, snow_row)):
            layers[name].append(values)
        for state in per_hour:
            per_hour[state].append(sum(1 for item in states if item == state))
        frame_status.append(_combined_status(states))

    total_values = len(samples) * len(valid_times)
    coverage = {
        "points_total": len(samples),
        "points_complete": sum(1 for states in sample_states if states == {COMPLETE}),
        "points_unavailable": sum(1 for states in sample_states if states == {UNAVAILABLE}),
        "per_hour": per_hour,
        "layers": {
            name: {
                "values": sum(1 for values in layers[name] for value in values if value is not None),
                "of": total_values,
            }
            for name in ("risk", *LAYER_KEYS)
        },
    }
    coverage["points_partial"] = coverage["points_total"] - coverage["points_complete"] - coverage["points_unavailable"]
    status = _combined_status(frame_status)
    fetched_at = dataset["fetched_at"]
    ttl = settings.WEATHER_CACHE_TTL_SECONDS
    return {
        "forecast_id": key.split(":", 1)[1][:16],
        "status": status,
        "reference_time": to_utc_iso(valid_times[0]),
        "reference_time_basis": "current_utc_hour",
        "valid_times": [to_utc_iso(moment) for moment in valid_times],
        "forecast_horizon_hours": FORECAST_HORIZON_HOURS,
        "time_step_hours": FORECAST_STEP_HOURS,
        "hours": len(valid_times),
        "generated_at": to_utc_iso(now),
        "fetched_at": to_utc_iso(fetched_at) if fetched_at else None,
        "stale_after": to_utc_iso(fetched_at + timedelta(seconds=ttl)) if fetched_at else None,
        "units": dict(UNITS),
        "load_weight_lbs": load,
        "risk_rules": {"version": RISK_RULES_VERSION, "load_weight_lbs": load},
        "corridor": _corridor_block(corridor, excluded),
        "points": [[sample.longitude, sample.latitude] for sample in samples],
        "point_routes": [list(sample.route_ids) for sample in samples],
        "point_offsets_miles": [sample.lateral_offset_miles for sample in samples],
        "layers": {
            "risk": {"unit": None, "values": layers["risk"]},
            **{name: {"unit": UNITS[name], "values": layers[name]} for name in LAYER_KEYS},
        },
        "frame_status": frame_status,
        "coverage": coverage,
        "weather": provider_block(),
        "warnings": _warnings(corridor, dataset["errors"], status, coverage, outside, excluded),
    }


def _corridor_block(corridor, excluded):
    return {
        "method": SAMPLING_METHOD,
        "route_ids": list(corridor.route_ids),
        "excluded_route_ids": list(excluded),
        "half_width_miles": corridor.half_width_miles,
        "lateral_offsets_miles": list(corridor.lateral_offsets_miles),
        "requested_spacing_miles": corridor.requested_spacing_miles,
        "spacing_miles": corridor.spacing_miles,
        "merge_radius_miles": corridor.merge_radius_miles,
        "max_samples": corridor.max_samples,
        "sample_count": len(corridor.samples),
        "route_sample_counts": dict(corridor.route_sample_counts),
        "reduced_resolution": corridor.reduced_resolution,
    }


def _warnings(corridor, errors, status, coverage, outside, excluded):
    warnings = []
    if corridor.reduced_resolution:
        warnings.append(
            {
                "code": "FORECAST_REDUCED_RESOLUTION",
                "message": f"These routes are long, so corridor samples are about {corridor.spacing_miles:.0f} mi apart "
                f"instead of {corridor.requested_spacing_miles:.0f} mi (at most {corridor.max_samples} sample points).",
                "details": {
                    "requested_spacing_miles": corridor.requested_spacing_miles,
                    "spacing_miles": corridor.spacing_miles,
                    "max_samples": corridor.max_samples,
                },
            }
        )
    if excluded:
        warnings.append(
            {
                "code": "FORECAST_ROUTES_NOT_SAMPLED",
                "message": "Some routes have no usable geometry, so their corridor is not shown.",
                "details": {"route_ids": list(excluded)},
            }
        )
    provider = {code: count for code, count in errors.items() if code not in LIMIT_ERROR_CODES}
    if provider:
        warnings.append(
            {
                "code": "WEATHER_PROVIDER_ERROR",
                "message": "The weather provider could not be reached for some corridor points. Try again shortly.",
                "details": {"error_codes": sorted(provider), "point_count": sum(provider.values())},
            }
        )
    for code, message in (
        (USAGE_LIMIT_CODE, "The weather service's usage limit for this server was reached. Try again later."),
        (LOCATION_LIMIT_CODE, "The corridor has more points than the server fetches weather for at once."),
    ):
        if errors.get(code):
            warnings.append({"code": code, "message": message, "details": {"point_count": errors[code]}})
    if outside:
        warnings.append(
            {
                "code": "WEATHER_OUTSIDE_FORECAST_RANGE",
                "message": "Some forecast hours are beyond the provider's forecast range.",
                "details": {"sample_hours": outside},
            }
        )
    if status != COMPLETE:
        warnings.append(
            {
                "code": "FORECAST_INCOMPLETE",
                "message": "Forecast values are missing for some corridor points or hours. Missing values are shown as "
                "missing, never as Low.",
                "details": {
                    "points_complete": coverage["points_complete"],
                    "points_partial": coverage["points_partial"],
                    "points_unavailable": coverage["points_unavailable"],
                },
            }
        )
    return warnings


def _no_corridor_response(reference, valid_times, load, now, route_ids):
    return {
        "forecast_id": None,
        "status": UNAVAILABLE,
        "reference_time": to_utc_iso(reference),
        "reference_time_basis": "current_utc_hour",
        "valid_times": [to_utc_iso(moment) for moment in valid_times],
        "forecast_horizon_hours": FORECAST_HORIZON_HOURS,
        "time_step_hours": FORECAST_STEP_HOURS,
        "hours": len(valid_times),
        "generated_at": to_utc_iso(now),
        "fetched_at": None,
        "stale_after": None,
        "units": dict(UNITS),
        "load_weight_lbs": load,
        "risk_rules": {"version": RISK_RULES_VERSION, "load_weight_lbs": load},
        "corridor": None,
        "points": [],
        "point_routes": [],
        "point_offsets_miles": [],
        "layers": {},
        "frame_status": [UNAVAILABLE] * len(valid_times),
        "coverage": None,
        "weather": provider_block(),
        "warnings": [
            {
                "code": "FORECAST_ROUTES_NOT_SAMPLED",
                "message": "No route has usable geometry, so no corridor forecast can be made.",
                "details": {"route_ids": list(route_ids)},
            }
        ],
    }


class CorridorForecastService:
    def __init__(
        self,
        route_store: RouteSetStore | None = None,
        weather: WeatherService | None = None,
        cache_alias: str = CACHE_ALIAS,
    ):
        self.route_store = route_store or RouteSetStore()
        self.weather = weather or WeatherService()
        self.cache_alias = cache_alias

    def forecast(self, route_set_id, load_weight_lbs=None, *, now=None, refresh=False) -> dict:
        started = time.monotonic()
        now = now or utc_now()
        stored = self.route_store.load(route_set_id)
        risk = RiskEngine(stored.load_weight_lbs if load_weight_lbs is None else load_weight_lbs)
        reference = floor_hour(now)
        valid_times = [reference + _STEP * frame for frame in range(FORECAST_FRAME_COUNT)]

        routes = [
            (route_id, analysis.coordinates, analysis.edge_geodesic_m)
            for route_id, analysis, _facts in stored.routes
            if isinstance(analysis, TravelProfile)
        ]
        excluded = [route_id for route_id, analysis, _facts in stored.routes if not isinstance(analysis, TravelProfile)]
        try:
            corridor = sample_corridor(
                routes,
                half_width_miles=settings.FORECAST_CORRIDOR_HALF_WIDTH_MILES,
                spacing_miles=settings.FORECAST_CORRIDOR_SPACING_MILES,
                max_samples=settings.FORECAST_MAX_SAMPLES,
            )
        except CorridorSamplingError:
            logger.warning("corridor forecast: no route could be sampled (%d routes)", len(stored.routes))
            route_ids = [route_id for route_id, *_rest in stored.routes]
            return _no_corridor_response(reference, valid_times, risk.load_weight_lbs, now, route_ids)

        key = _dataset_key(route_set_id, corridor, reference)
        refresh = refresh and self.weather.claim_refresh("corridor", route_set_id)
        dataset, cached = self._weather_dataset(key, corridor, valid_times, now, refresh)
        response = _build_response(key, dataset, corridor, valid_times, risk, now, excluded)
        logger.info(
            "corridor forecast: samples=%d frames=%d status=%s cached=%s duration_ms=%.0f",
            len(corridor.samples),
            len(valid_times),
            response["status"],
            cached,
            (time.monotonic() - started) * 1000,
        )
        return response

    def _weather_dataset(self, key, corridor, valid_times, now, refresh=False):
        ttl = settings.WEATHER_CACHE_TTL_SECONDS
        cache = caches[self.cache_alias]
        with _flight_guard:
            flight = _flight_locks.setdefault(key, [threading.Lock(), 0])
            flight[1] += 1
        try:
            with flight[0]:
                if ttl > 0 and not refresh:
                    cached = cache.get(key)
                    if cached is not None:
                        return cached, True
                dataset = self._build_dataset(corridor, valid_times, now, refresh)
                if ttl > 0 and not dataset["errors"] and dataset["fetched_at"] is not None:
                    remaining = (dataset["fetched_at"] + timedelta(seconds=ttl) - utc_now()).total_seconds()
                    if remaining >= 1:
                        cache.set(key, dataset, int(remaining))
                return dataset, False
        finally:
            with _flight_guard:
                flight[1] -= 1
                if flight[1] == 0:
                    _flight_locks.pop(key, None)

    def _build_dataset(self, corridor, valid_times, now, refresh=False):
        locations = {(sample.latitude, sample.longitude): list(valid_times) for sample in corridor.samples}
        forecasts = self.weather.get_forecasts(locations, now=now, refresh=refresh)
        frames = []
        for moment in valid_times:
            row = []
            for sample in corridor.samples:
                weather = match_checkpoint_weather(forecasts[(sample.latitude, sample.longitude)], moment)
                row.append((weather[WIND], weather[RAIN], weather[SNOW], weather["status"]))
            frames.append(tuple(row))
        errors = {}
        fetched = []
        for forecast in forecasts.values():
            if forecast.error_code:
                errors[forecast.error_code] = errors.get(forecast.error_code, 0) + 1
            elif forecast.fetched_at is not None:
                fetched.append(forecast.fetched_at)
        return {"frames": tuple(frames), "errors": errors, "fetched_at": min(fetched) if fetched else None}
