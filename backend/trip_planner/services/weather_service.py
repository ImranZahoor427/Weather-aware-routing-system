import logging
import math
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import UTC, datetime, timedelta
from datetime import time as dtime

from django.conf import settings
from django.core.cache import caches

from ..constants import (
    WEATHER_ATTRIBUTION,
    WEATHER_ATTRIBUTION_URL,
    WEATHER_CALL_WINDOW_DAYS,
    WEATHER_FORECAST_HORIZON_HOURS,
    WEATHER_HOURLY_VARIABLES,
    WEATHER_LICENCE,
    WEATHER_LICENCE_URL,
    WEATHER_PROVIDER_ID,
    WEATHER_PROVIDER_NAME,
    WEATHER_REFRESH_COOLDOWN_SECONDS,
    WEATHER_REQUEST_TIMEZONE,
    WEATHER_REQUEST_UNITS,
)
from ..domain import LocationForecast
from ..exceptions import (
    InvalidUpstreamResponse,
    UpstreamHttpError,
    UpstreamRateLimited,
    UpstreamTimeout,
    UpstreamUnavailable,
)
from ..providers.open_meteo import ForecastWindowRejected, OpenMeteoProvider
from ..utils.datetime_utils import to_utc_iso, utc_now
from .caching import cache_key
from .weather_matching_service import (
    OUTSIDE_FORECAST_RANGE,
    PROVIDER_ERROR,
    floor_hour,
    match_checkpoint_weather,
    summarize_route_weather,
)

logger = logging.getLogger(__name__)

CACHE_ALIAS = "weather"
USAGE_LIMIT_CODE = "WEATHER_USAGE_LIMIT_REACHED"
LOCATION_LIMIT_CODE = "WEATHER_LOCATION_LIMIT"
_HOUR = timedelta(hours=1)


class UsageBudget:
    _WINDOWS = (("minute", 60), ("hour", 3600), ("day", 86400))

    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._events = deque()
        self._lock = threading.Lock()

    def _limits(self):
        return {
            "minute": settings.WEATHER_BUDGET_PER_MINUTE,
            "hour": settings.WEATHER_BUDGET_PER_HOUR,
            "day": settings.WEATHER_BUDGET_PER_DAY,
        }

    def try_reserve(self, calls):
        with self._lock:
            now = self._clock()
            while self._events and self._events[0][0] <= now - 86400:
                self._events.popleft()
            limits = self._limits()
            for name, seconds in self._WINDOWS:
                used = sum(count for moment, count in self._events if moment > now - seconds)
                if used + calls > limits[name]:
                    logger.warning("weather usage budget reached (%s window)", name)
                    return False
            self._events.append((now, calls))
            return True

    def reset(self):
        with self._lock:
            self._events.clear()


usage_budget = UsageBudget()


def call_weight(days):
    return max(1, math.ceil(days / WEATHER_CALL_WINDOW_DAYS))


def _day_key(location, day):
    return cache_key(
        "weather",
        settings.OPEN_METEO_BASE_URL,
        {
            "provider": WEATHER_PROVIDER_ID,
            "latitude": f"{location[0]:.6f}",
            "longitude": f"{location[1]:.6f}",
            "day": day.isoformat(),
            "variables": list(WEATHER_HOURLY_VARIABLES),
            "units": WEATHER_REQUEST_UNITS,
            "timezone": WEATHER_REQUEST_TIMEZONE,
            "models": "provider_default",
        },
    )


def _day_entries(series, fetched_at):
    entries = {}
    for position, hour in enumerate(series.times):
        entry = entries.setdefault(
            hour.date(),
            {
                "fetched_at": fetched_at,
                "grid": (series.grid_latitude, series.grid_longitude, series.elevation_meters),
                "units": dict(series.units),
                "unavailable": series.unavailable,
                "hours": {},
            },
        )
        entry["hours"][hour] = {variable: series.values[variable][position] for variable in WEATHER_HOURLY_VARIABLES}
    return entries


def horizon_end(now):
    return floor_hour(now) + timedelta(hours=WEATHER_FORECAST_HORIZON_HOURS)


def _needed_days(etas, last_hour):
    days = set()
    for eta in etas:
        start = floor_hour(eta)
        for hour in (start, start + _HOUR):
            if hour <= last_hour:
                days.add(hour.date())
    return days


def _error_code(error):
    if isinstance(error, UpstreamTimeout):
        return "UPSTREAM_TIMEOUT"
    if isinstance(error, UpstreamRateLimited):
        return "UPSTREAM_RATE_LIMITED"
    if isinstance(error, UpstreamUnavailable):
        return "UPSTREAM_UNAVAILABLE"
    if isinstance(error, InvalidUpstreamResponse):
        return "INVALID_UPSTREAM_RESPONSE"
    return "UPSTREAM_ERROR"


def _merge(location, day_entries):
    hours, units, unavailable = {}, {}, frozenset()
    grid, fetched = (None, None, None), None
    for entry in day_entries:
        hours.update(entry["hours"])
        units = units or entry["units"]
        unavailable = unavailable | entry["unavailable"]
        grid = grid if grid[0] is not None else entry["grid"]
        fetched = entry["fetched_at"] if fetched is None else min(fetched, entry["fetched_at"])
    return LocationForecast(
        latitude=location[0],
        longitude=location[1],
        grid_latitude=grid[0],
        grid_longitude=grid[1],
        elevation_meters=grid[2],
        fetched_at=fetched,
        hours=hours,
        units=units,
        unavailable_variables=unavailable,
    )


def _batches(missing, last_hour):
    groups = {}
    for location, days in missing.items():
        groups.setdefault((min(days), max(days)), []).append(location)
    size = settings.WEATHER_BATCH_SIZE
    batches = []
    for (first, last), group in sorted(groups.items()):
        start = datetime.combine(first, dtime(0), tzinfo=UTC)
        end = min(datetime.combine(last, dtime(23), tzinfo=UTC), last_hour)
        for offset in range(0, len(group), size):
            batches.append((group[offset : offset + size], start, end))
    return batches


def parse_eta(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)


def provider_block():
    return {
        "provider": WEATHER_PROVIDER_NAME,
        "provider_id": WEATHER_PROVIDER_ID,
        "attribution": WEATHER_ATTRIBUTION,
        "attribution_url": WEATHER_ATTRIBUTION_URL,
        "licence": WEATHER_LICENCE,
        "licence_url": WEATHER_LICENCE_URL,
    }


def weather_warnings(routes, last_hour):
    def affected(predicate):
        ids, count = [], 0
        for route in routes:
            hits = sum(1 for checkpoint in route["checkpoints"] if predicate(checkpoint["weather"]))
            if hits:
                ids.append(route["id"])
                count += hits
        return ids, count

    warnings = []
    incomplete = [
        route
        for route in routes
        if route["checkpoints"] and route["weather_analysis_status"] != "complete"
    ]
    if incomplete:
        warnings.append(
            {
                "code": "WEATHER_INCOMPLETE",
                "message": "Weather forecasts are missing for some checkpoints. "
                "Route conditions there could not be evaluated.",
                "details": {
                    "routes": [
                        {
                            "route_id": route["id"],
                            "fully_evaluated": route["weather_coverage"]["fully_evaluated"],
                            "total_checkpoints": route["weather_coverage"]["total_checkpoints"],
                        }
                        for route in incomplete
                    ]
                },
            }
        )
    ids, count = affected(
        lambda weather: weather["status"] == OUTSIDE_FORECAST_RANGE
        or weather["error_code"] == "ETA_OUTSIDE_FORECAST_RANGE"
    )
    if ids:
        warnings.append(
            {
                "code": "WEATHER_OUTSIDE_FORECAST_RANGE",
                "message": "Weather forecasts are not available for the entire trip at the selected departure time.",
                "details": {
                    "route_ids": ids,
                    "checkpoint_count": count,
                    "forecast_horizon_end": to_utc_iso(last_hour),
                },
            }
        )
    ids, count = affected(lambda weather: weather["status"] == PROVIDER_ERROR)
    if ids:
        codes = sorted(
            {
                checkpoint["weather"]["error_code"]
                for route in routes
                for checkpoint in route["checkpoints"]
                if checkpoint["weather"]["status"] == PROVIDER_ERROR
            }
        )
        warnings.append(
            {
                "code": "WEATHER_PROVIDER_ERROR",
                "message": "The weather provider could not be reached for some checkpoints. Try again shortly.",
                "details": {"route_ids": ids, "checkpoint_count": count, "error_codes": codes},
            }
        )
    for code, message in (
        (USAGE_LIMIT_CODE, "The weather service's usage limit for this server was reached. Try again later."),
        (LOCATION_LIMIT_CODE, "This trip has more checkpoint locations than the server fetches weather for at once."),
    ):
        ids, count = affected(lambda weather, code=code: weather["error_code"] == code)
        if ids:
            warnings.append({"code": code, "message": message, "details": {"route_ids": ids, "checkpoint_count": count}})
    return warnings


class WeatherService:
    def __init__(
        self,
        provider: OpenMeteoProvider | None = None,
        budget: UsageBudget | None = None,
        cache_alias: str = CACHE_ALIAS,
    ):
        self.provider = provider or OpenMeteoProvider()
        self.budget = budget or usage_budget
        self.cache_alias = cache_alias

    def get_forecasts(self, etas_by_location, *, now=None, refresh=False) -> dict:
        now = now or utc_now()
        last_hour = horizon_end(now)
        locations = list(etas_by_location)
        limit = settings.WEATHER_MAX_LOCATIONS_PER_TRIP
        over_limit = set(locations[limit:])
        if over_limit:
            logger.warning("weather location limit: %d of %d locations not fetched", len(over_limit), len(locations))

        entries = {}
        missing = {}
        for location in locations[:limit]:
            for day in _needed_days(etas_by_location[location], last_hour):
                cached = None if refresh else self._cache_get(location, day)
                if cached is not None:
                    entries[(location, day)] = cached
                else:
                    missing.setdefault(location, set()).add(day)

        failures = {location: LOCATION_LIMIT_CODE for location in over_limit}
        failures.update(self._fetch_missing(missing, last_hour, entries))

        forecasts = {}
        for location in locations:
            if location in failures:
                forecasts[location] = LocationForecast(
                    latitude=location[0], longitude=location[1], error_code=failures[location]
                )
                continue
            days = sorted(day for (place, day) in entries if place == location)
            forecasts[location] = _merge(location, [entries[(location, day)] for day in days])
        return forecasts

    def attach_weather(self, routes, *, now=None, refresh=False) -> tuple[dict, list]:
        now = now or utc_now()
        etas_by_location = {}
        for route in routes:
            for checkpoint in route["checkpoints"]:
                location = (checkpoint["latitude"], checkpoint["longitude"])
                etas_by_location.setdefault(location, []).append(parse_eta(checkpoint["eta"]))
        forecasts = self.get_forecasts(etas_by_location, now=now, refresh=refresh) if etas_by_location else {}

        for route in routes:
            for checkpoint in route["checkpoints"]:
                forecast = forecasts[(checkpoint["latitude"], checkpoint["longitude"])]
                weather = match_checkpoint_weather(forecast, parse_eta(checkpoint["eta"]))
                checkpoint["weather_status"] = weather["status"]
                checkpoint["weather"] = weather
            if route["checkpoints"]:
                status, coverage, summary = summarize_route_weather(route["checkpoints"])
            else:
                status, coverage, summary = "unavailable", None, None
            route["weather_analysis_status"] = status
            route["weather_coverage"] = coverage
            route["weather_summary"] = summary

        statuses = {route["weather_analysis_status"] for route in routes}
        if statuses == {"complete"}:
            trip_status = "complete"
        elif statuses <= {"unavailable"}:
            trip_status = "unavailable"
        else:
            trip_status = "partial"
        last_hour = horizon_end(now)
        block = {
            "status": trip_status,
            **provider_block(),
            "forecast_horizon_end": to_utc_iso(last_hour),
            "rates_are_hourly_averages": True,
        }
        return block, weather_warnings(routes, last_hour)

    def _fetch_missing(self, missing, last_hour, entries):
        failures = {}
        if not missing:
            return failures
        batches = _batches(missing, last_hour)
        runnable = []
        for batch in batches:
            locations, start, end = batch
            days = (end.date() - start.date()).days + 1
            if self.budget.try_reserve(len(locations) * call_weight(days)):
                runnable.append(batch)
            else:
                failures.update({location: USAGE_LIMIT_CODE for location in locations})
        if not runnable:
            return failures

        started = time.monotonic()
        pool = ThreadPoolExecutor(max_workers=min(settings.WEATHER_MAX_CONCURRENCY, len(runnable)))
        try:
            futures = {pool.submit(self.provider.fetch_hourly, *batch): batch for batch in runnable}
            done, pending = wait(futures, timeout=settings.WEATHER_TOTAL_TIMEOUT_SECONDS)
        finally:
            pool.shutdown(wait=False, cancel_futures=True)

        outcomes = []
        for future, batch in futures.items():
            locations = batch[0]
            if future in pending:
                failures.update({location: "UPSTREAM_TIMEOUT" for location in locations})
                outcomes.append("deadline")
                continue
            try:
                series_list = future.result()
            except ForecastWindowRejected:
                outcomes.append("outside_range")
                continue
            except (UpstreamTimeout, UpstreamRateLimited, UpstreamUnavailable, InvalidUpstreamResponse, UpstreamHttpError) as error:
                failures.update({location: _error_code(error) for location in locations})
                outcomes.append(_error_code(error))
                continue
            except Exception:  # noqa: BLE001
                logger.exception("weather batch failed unexpectedly")
                failures.update({location: "UPSTREAM_ERROR" for location in locations})
                outcomes.append("error")
                continue
            fetched_at = utc_now()
            for location, series in zip(locations, series_list, strict=True):
                for day, entry in _day_entries(series, fetched_at).items():
                    if day in missing[location]:
                        entries[(location, day)] = entry
                    self._cache_set(location, day, entry)
            outcomes.append("ok")
        logger.info(
            "weather fetch: batches=%d locations=%d outcomes=%s duration_ms=%.0f",
            len(runnable),
            sum(len(batch[0]) for batch in runnable),
            ",".join(outcomes),
            (time.monotonic() - started) * 1000,
        )
        return failures

    def claim_refresh(self, scope, route_set_id):
        if settings.WEATHER_CACHE_TTL_SECONDS <= 0:
            return True
        key = f"weather-refresh:{scope}:{route_set_id}"
        return caches[self.cache_alias].add(key, True, WEATHER_REFRESH_COOLDOWN_SECONDS)

    def _cache_get(self, location, day):
        if settings.WEATHER_CACHE_TTL_SECONDS <= 0:
            return None
        return caches[self.cache_alias].get(_day_key(location, day))

    def _cache_set(self, location, day, entry):
        if settings.WEATHER_CACHE_TTL_SECONDS > 0:
            caches[self.cache_alias].set(_day_key(location, day), entry, settings.WEATHER_CACHE_TTL_SECONDS)
