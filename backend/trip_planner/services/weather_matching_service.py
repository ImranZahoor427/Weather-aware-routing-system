from datetime import UTC, timedelta

from ..constants import WEATHER_PROVIDER_ID
from ..utils.datetime_utils import to_utc_iso
from ..utils.units import accumulation_to_hourly_rate, depth_sum_to_inches, depth_to_inches, wind_speed_to_mph
from ..utils.weather_codes import describe_weather_code

AVAILABLE = "available"
PARTIAL = "partial"
UNAVAILABLE = "unavailable"
OUTSIDE_FORECAST_RANGE = "outside_forecast_range"
PROVIDER_ERROR = "provider_error"

WIND = "wind_speed_mph"
RAIN = "rain_rate_in_per_hour"
SNOW = "snowfall_rate_in_per_hour"
MEASUREMENTS = (WIND, RAIN, SNOW)

ETA_OUTSIDE_FORECAST_RANGE = "ETA_OUTSIDE_FORECAST_RANGE"
MISSING_FORECAST_VALUES = "MISSING_FORECAST_VALUES"
LIMIT_ERROR_CODES = frozenset({"WEATHER_USAGE_LIMIT_REACHED", "WEATHER_LOCATION_LIMIT"})

_HOUR = timedelta(hours=1)
_OUTSIDE = "outside"
_MISSING = "missing"


def floor_hour(moment):
    return moment.astimezone(UTC).replace(minute=0, second=0, microsecond=0)


def match_checkpoint_weather(forecast, eta):
    eta = eta.astimezone(UTC)
    result = {
        "status": None,
        "provider": WEATHER_PROVIDER_ID,
        "checkpoint_eta": to_utc_iso(eta),
        "fetched_at": to_utc_iso(forecast.fetched_at) if forecast.fetched_at else None,
        WIND: None,
        RAIN: None,
        SNOW: None,
        "wind_matching_method": None,
        "wind_source_timestamps": [],
        "precipitation_interval_start": None,
        "precipitation_interval_end": None,
        "weather_code": None,
        "condition": None,
        "requested_location": {"latitude": forecast.latitude, "longitude": forecast.longitude},
        "forecast_location": _grid(forecast),
        "source_values": {},
        "missing_fields": list(MEASUREMENTS),
        "error_code": None,
    }
    if forecast.error_code:
        result["status"] = UNAVAILABLE if forecast.error_code in LIMIT_ERROR_CODES else PROVIDER_ERROR
        result["error_code"] = forecast.error_code
        return result

    hours, units = forecast.hours or {}, forecast.units or {}
    start = floor_hour(eta)
    end = start + _HOUR
    reasons = {}

    wind_hours = [start] if eta == start else [start, end]
    if all(hour in hours for hour in wind_hours):
        raw = [hours[hour].get("wind_speed_10m") for hour in wind_hours]
        result["source_values"]["wind_speed_10m"] = {"unit": units.get("wind_speed_10m"), "values": raw}
        if all(value is not None for value in raw):
            speeds = [wind_speed_to_mph(value, units["wind_speed_10m"]) for value in raw]
            if len(speeds) == 1:
                result[WIND] = speeds[0]
                result["wind_matching_method"] = "exact_hour"
            else:
                fraction = (eta - start) / _HOUR
                result[WIND] = speeds[0] + (speeds[1] - speeds[0]) * fraction
                result["wind_matching_method"] = "linear_interpolation"
            result["wind_source_timestamps"] = [to_utc_iso(hour) for hour in wind_hours]
        else:
            reasons[WIND] = _MISSING
    else:
        reasons[WIND] = _OUTSIDE

    if end in hours:
        values = hours[end]
        result["precipitation_interval_start"] = to_utc_iso(start)
        result["precipitation_interval_end"] = to_utc_iso(end)
        for variable in ("rain", "showers", "snowfall"):
            result["source_values"][variable] = {"unit": units.get(variable), "value": values.get(variable)}
        rain, showers = values.get("rain"), values.get("showers")
        if rain is not None and showers is not None:
            depth = depth_sum_to_inches(((rain, units["rain"]), (showers, units["showers"])))
            result[RAIN] = accumulation_to_hourly_rate(depth)
        else:
            reasons[RAIN] = _MISSING
        snowfall = values.get("snowfall")
        if snowfall is not None:
            result[SNOW] = accumulation_to_hourly_rate(depth_to_inches(snowfall, units["snowfall"]))
        else:
            reasons[SNOW] = _MISSING
        described = describe_weather_code(values.get("weather_code"))
        if described:
            result["weather_code"] = described["code"]
            result["condition"] = {"group": described["condition"], "description": described["description"]}
    else:
        reasons[RAIN] = reasons[SNOW] = _OUTSIDE

    available = [name for name in MEASUREMENTS if result[name] is not None]
    result["missing_fields"] = [name for name in MEASUREMENTS if result[name] is None]
    if len(available) == len(MEASUREMENTS):
        result["status"] = AVAILABLE
        return result
    outside = _OUTSIDE in reasons.values()
    result["error_code"] = ETA_OUTSIDE_FORECAST_RANGE if outside else MISSING_FORECAST_VALUES
    if available:
        result["status"] = PARTIAL
    elif all(reason == _OUTSIDE for reason in reasons.values()):
        result["status"] = OUTSIDE_FORECAST_RANGE
    else:
        result["status"] = UNAVAILABLE
    return result


def _grid(forecast):
    if forecast.grid_latitude is None:
        return None
    return {
        "latitude": forecast.grid_latitude,
        "longitude": forecast.grid_longitude,
        "elevation_meters": forecast.elevation_meters,
    }


def summarize_route_weather(checkpoints):
    total = len(checkpoints)
    by_status = {status: 0 for status in (AVAILABLE, PARTIAL, UNAVAILABLE, OUTSIDE_FORECAST_RANGE, PROVIDER_ERROR)}
    for checkpoint in checkpoints:
        by_status[checkpoint["weather"]["status"]] += 1
    full, partial = by_status[AVAILABLE], by_status[PARTIAL]
    coverage = {
        "total_checkpoints": total,
        "fully_evaluated": full,
        "partially_evaluated": partial,
        "not_evaluated": total - full - partial,
        "coverage_percent": round(full / total * 100, 1) if total else 0.0,
        "by_status": by_status,
    }
    summary = {"complete_coverage": total > 0 and full == total}
    for name in MEASUREMENTS:
        best = None
        evaluated = 0
        for checkpoint in checkpoints:
            value = checkpoint["weather"][name]
            if value is None:
                continue
            evaluated += 1
            if best is None or value > best["value"]:
                best = {"value": value, "checkpoint_id": checkpoint["id"]}
        summary[f"max_{name}"] = best
        summary[f"{name}_checkpoints"] = evaluated
    if total and full == total:
        status = "complete"
    elif full or partial:
        status = "partial"
    else:
        status = "unavailable"
    return status, coverage, summary
