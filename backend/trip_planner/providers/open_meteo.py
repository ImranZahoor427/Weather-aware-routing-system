import logging
import math
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from django.conf import settings

from ..constants import (
    OPEN_METEO_FORECAST_PATH,
    WEATHER_DISPLAY_VARIABLES,
    WEATHER_HOURLY_VARIABLES,
    WEATHER_MAX_GRID_DISTANCE_METERS,
    WEATHER_MAX_HOURS_PER_LOCATION,
    WEATHER_REQUEST_TIMEZONE,
    WEATHER_REQUEST_UNITS,
    WEATHER_REQUIRED_VARIABLES,
)
from ..exceptions import InvalidUpstreamResponse, UpstreamHttpError
from ..utils.geodesic import distance_meters
from ..utils.geometry import is_valid_coordinate
from ..utils.units import is_supported_depth_unit, is_supported_wind_unit
from .http_client import ProviderHttpClient, get_shared_client

logger = logging.getLogger(__name__)

CLIENT_NAME = "open-meteo"
_HOUR = timedelta(hours=1)
_TIME_FORMAT = "%Y-%m-%dT%H:%M"


class ForecastWindowRejected(Exception):
    pass
@dataclass(frozen=True)
class HourlySeries:
    requested_latitude: float
    requested_longitude: float
    grid_latitude: float
    grid_longitude: float
    elevation_meters: float | None
    times: tuple
    units: dict
    values: dict
    unavailable: frozenset = field(default_factory=frozenset)
    invalid_value_count: int = 0


def open_meteo_client():
    return get_shared_client(
        CLIENT_NAME,
        lambda: ProviderHttpClient(
            name=CLIENT_NAME,
            base_url=settings.OPEN_METEO_BASE_URL,
            timeout_seconds=settings.WEATHER_TIMEOUT_SECONDS,
        ),
    )


def format_hour(value):
    return value.astimezone(UTC).strftime(_TIME_FORMAT)


def build_params(locations, start_hour, end_hour):
    if not locations:
        raise ValueError("At least one location is required.")
    for latitude, longitude in locations:
        if not is_valid_coordinate(latitude, longitude):
            raise ValueError("Weather locations must be valid coordinates.")
    if start_hour > end_hour or start_hour.minute or end_hour.minute:
        raise ValueError("The forecast window must be whole hours, start <= end.")
    return {
        "latitude": ",".join(f"{latitude:.6f}" for latitude, _ in locations),
        "longitude": ",".join(f"{longitude:.6f}" for _, longitude in locations),
        "hourly": ",".join(WEATHER_HOURLY_VARIABLES),
        **WEATHER_REQUEST_UNITS,
        "timezone": WEATHER_REQUEST_TIMEZONE,
        "start_hour": format_hour(start_hour),
        "end_hour": format_hour(end_hour),
    }


class OpenMeteoProvider:
    def __init__(self, client: ProviderHttpClient | None = None):
        self._client = client

    @property
    def client(self) -> ProviderHttpClient:
        return self._client or open_meteo_client()

    def fetch_hourly(self, locations, start_hour, end_hour) -> list[HourlySeries]:
        params = build_params(locations, start_hour, end_hour)
        try:
            payload = self.client.get_json(OPEN_METEO_FORECAST_PATH, params=params)
        except UpstreamHttpError as error:
            message = (error.provider_message or "").lower()
            if error.upstream_status == 400 and "out of allowed range" in message:
                raise ForecastWindowRejected() from None
            raise
        return parse_forecast(payload, locations, start_hour, end_hour)


def parse_forecast(payload, locations, start_hour, end_hour):
    if isinstance(payload, dict) and len(locations) == 1:
        items = [payload]
    elif isinstance(payload, list):
        items = payload
    else:
        return _invalid("unexpected payload shape")
    if len(items) != len(locations):
        return _invalid("location count mismatch")
    return [
        _parse_item(item, position, location, start_hour, end_hour)
        for position, (item, location) in enumerate(zip(items, locations, strict=True))
    ]


def _parse_item(item, position, location, start_hour, end_hour):
    if not isinstance(item, dict):
        return _invalid("location item is not an object")
    if item.get("error"):
        return _invalid("location item carries an error")
    location_id = item.get("location_id", 0 if position == 0 else None)
    if isinstance(location_id, bool) or location_id != position:
        return _invalid("location_id does not match the request order")
    if item.get("utc_offset_seconds") != 0:
        return _invalid("non-UTC response")

    grid_latitude, grid_longitude = item.get("latitude"), item.get("longitude")
    if not is_valid_coordinate(grid_latitude, grid_longitude):
        return _invalid("invalid grid coordinates")
    if distance_meters(location, (grid_latitude, grid_longitude)) > WEATHER_MAX_GRID_DISTANCE_METERS:
        return _invalid("grid cell too far from the requested location")
    elevation = item.get("elevation")
    if isinstance(elevation, bool) or not isinstance(elevation, int | float) or not math.isfinite(elevation):
        elevation = None

    hourly, units = item.get("hourly"), item.get("hourly_units")
    if not isinstance(hourly, dict) or not isinstance(units, dict):
        return _invalid("missing hourly data")
    if units.get("time") not in (None, "iso8601"):
        return _invalid("unexpected time format")
    times = _parse_times(hourly.get("time"), start_hour, end_hour)

    values, parsed_units, unavailable, invalid = {}, {}, set(), 0
    for variable in WEATHER_HOURLY_VARIABLES:
        unit = units.get(variable)
        column = hourly.get(variable)
        if not isinstance(column, list) or len(column) != len(times) or not _unit_supported(variable, unit):
            unavailable.add(variable)
            values[variable] = (None,) * len(times)
            parsed_units[variable] = unit if isinstance(unit, str) else None
            continue
        cleaned = []
        for raw in column:
            value = _clean_value(variable, raw)
            if value is None and raw is not None:
                invalid += 1
            cleaned.append(value)
        values[variable] = tuple(cleaned)
        parsed_units[variable] = unit
    if invalid or unavailable:
        logger.warning(
            "open-meteo location %d: %d invalid values, unavailable variables: %s",
            position,
            invalid,
            ",".join(sorted(unavailable)) or "none",
        )
    return HourlySeries(
        requested_latitude=location[0],
        requested_longitude=location[1],
        grid_latitude=float(grid_latitude),
        grid_longitude=float(grid_longitude),
        elevation_meters=float(elevation) if elevation is not None else None,
        times=times,
        units=parsed_units,
        values=values,
        unavailable=frozenset(unavailable),
        invalid_value_count=invalid,
    )


def _parse_times(raw_times, start_hour, end_hour):
    if not isinstance(raw_times, list) or len(raw_times) > WEATHER_MAX_HOURS_PER_LOCATION:
        return _invalid("invalid time axis")
    times = []
    for raw in raw_times:
        if not isinstance(raw, str) or len(raw) > 25:
            return _invalid("invalid timestamp")
        try:
            moment = datetime.fromisoformat(raw)
        except ValueError:
            return _invalid("invalid timestamp")
        if moment.tzinfo is not None:
            if moment.utcoffset() != timedelta(0):
                return _invalid("non-UTC timestamp")
            moment = moment.replace(tzinfo=None)
        moment = moment.replace(tzinfo=UTC)
        if moment.minute or moment.second or moment.microsecond:
            return _invalid("timestamp not on the hour")
        if times and moment - times[-1] != _HOUR:
            return _invalid("timestamps not consecutive hours")
        times.append(moment)
    if times and (times[0] < start_hour or times[-1] > end_hour):
        return _invalid("timestamps outside the requested window")
    return tuple(times)


def _unit_supported(variable, unit):
    if variable == "wind_speed_10m":
        return is_supported_wind_unit(unit)
    if variable in WEATHER_DISPLAY_VARIABLES:
        return unit in (None, "wmo code")
    return is_supported_depth_unit(unit)


def _clean_value(variable, raw):
    if raw is None or isinstance(raw, bool) or not isinstance(raw, int | float) or not math.isfinite(raw):
        return None
    if variable in WEATHER_DISPLAY_VARIABLES:
        return int(raw) if float(raw).is_integer() and 0 <= raw <= 99 else None
    if variable in WEATHER_REQUIRED_VARIABLES and raw < 0:
        return None
    return raw


def _invalid(reason):
    logger.warning("open-meteo response rejected: %s", reason)
    raise InvalidUpstreamResponse()
