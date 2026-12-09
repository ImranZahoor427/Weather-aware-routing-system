import contextvars
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace

from django.conf import settings

from ..constants import (
    NEAR_DUPLICATE_SHARED_FRACTION,
    NEAR_DUPLICATE_TOLERANCE_METERS,
    ORS_ALTERNATIVES_MAX_METERS,
    ORS_DEFAULT_SNAP_RADIUS_METERS,
    ORS_SNAP_RADII_METERS,
    REQUESTED_ROUTE_COUNT,
)
from ..domain import Route
from ..exceptions import NoRouteFound
from ..providers.ors_routing import (
    ROUTE_OPTIONS,
    STANDARD,
    UNMATCHED_WAYPOINT,
    AlternativesNotAvailable,
    OrsRoutingProvider,
)
from ..utils.geometry import haversine_miles, shared_path_fraction
from ..utils.units import miles_to_meters
from .caching import cache_key, cached

STRATEGY_ALTERNATIVES = "alternatives"
STRATEGY_OPTIONS = "options"
WAYPOINTS = ("origin", "destination")


@dataclass(frozen=True)
class LocationAdjustment:
    waypoint: str
    requested: tuple[float, float]
    matched: tuple[float, float]
    distance_meters: float
    search_radius_meters: int


@dataclass(frozen=True)
class RoutingResult:
    routes: tuple[Route, ...]
    strategy: str
    provider_route_count: int
    duplicates_removed: int
    unavailable_options: tuple[str, ...] = ()
    location_adjustments: tuple[LocationAdjustment, ...] = ()


class RoutingService:
    def __init__(self, provider: OrsRoutingProvider | None = None):
        self.provider = provider or OrsRoutingProvider()

    def get_truck_routes(self, origin, destination) -> RoutingResult:
        radiuses = None
        while True:
            try:
                result = self._route(origin, destination, radiuses)
            except NoRouteFound as error:
                reason = (error.error_details or {}).get("reason")
                radiuses = widen_search_radius(radiuses, UNMATCHED_WAYPOINT.get(reason))
                if radiuses is None:
                    raise
                continue
            adjustments = location_adjustments(origin, destination, result.routes, radiuses)
            return replace(result, location_adjustments=adjustments)

    def _route(self, origin, destination, radiuses):
        straight_meters = miles_to_meters(
            haversine_miles(origin["latitude"], origin["longitude"], destination["latitude"], destination["longitude"])
        )
        if straight_meters <= ORS_ALTERNATIVES_MAX_METERS:
            try:
                routes = _cached_routes(
                    origin,
                    destination,
                    STRATEGY_ALTERNATIVES,
                    radiuses,
                    lambda: tuple(self.provider.fetch_alternatives(origin, destination, radiuses)),
                )
                return _result(routes, STRATEGY_ALTERNATIVES, ())
            except AlternativesNotAvailable:
                pass
        routes, unavailable = _cached_routes(
            origin, destination, STRATEGY_OPTIONS, radiuses, lambda: self._options(origin, destination, radiuses)
        )
        return _result(routes, STRATEGY_OPTIONS, unavailable)

    def _options(self, origin, destination, radiuses=None):
        fetched, pending = {}, ROUTE_OPTIONS
        if radiuses is not None:
            fetched[STANDARD.id] = self.provider.fetch_option(origin, destination, STANDARD, radiuses)
            pending = tuple(option for option in ROUTE_OPTIONS if option is not STANDARD)
        workers = max(1, min(len(pending), settings.EXTERNAL_API_MAX_CONCURRENCY))
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="ors-route") as pool:
            futures = [
                pool.submit(contextvars.copy_context().run, self._fetch_option, origin, destination, option, radiuses)
                for option in pending
            ]
            for option, future in zip(pending, futures, strict=True):
                fetched[option.id] = future.result()

        routes, unavailable = [], []
        for option in ROUTE_OPTIONS:
            route = fetched[option.id]
            if route is None:
                if option is STANDARD:
                    raise NoRouteFound(details={"reason": "no_route"})
                unavailable.append(option.id)
            else:
                routes.append(route)
        return tuple(routes), tuple(unavailable)

    def _fetch_option(self, origin, destination, option, radiuses=None):
        try:
            return self.provider.fetch_option(origin, destination, option, radiuses)
        except NoRouteFound:
            if option is STANDARD:
                raise
            return None


def widen_search_radius(radiuses, waypoint_index):
    if waypoint_index is None:
        return None
    current = list(radiuses or (ORS_DEFAULT_SNAP_RADIUS_METERS,) * len(WAYPOINTS))
    larger = [radius for radius in ORS_SNAP_RADII_METERS if radius > current[waypoint_index]]
    if not larger:
        return None
    current[waypoint_index] = larger[0]
    return tuple(current)


def location_adjustments(origin, destination, routes, radiuses):
    if radiuses is None or not routes:
        return ()
    adjustments = []
    for index, (name, point) in enumerate(zip(WAYPOINTS, (origin, destination), strict=True)):
        if radiuses[index] <= ORS_DEFAULT_SNAP_RADIUS_METERS:
            continue
        ends = [route.coordinates[0] if index == 0 else route.coordinates[-1] for route in routes]
        distances = [
            miles_to_meters(haversine_miles(point["latitude"], point["longitude"], end[0], end[1])) for end in ends
        ]
        farthest = max(range(len(ends)), key=distances.__getitem__)
        adjustments.append(
            LocationAdjustment(
                waypoint=name,
                requested=(point["latitude"], point["longitude"]),
                matched=ends[farthest],
                distance_meters=distances[farthest],
                search_radius_meters=radiuses[index],
            )
        )
    return tuple(adjustments)


def _cached_routes(origin, destination, strategy, radiuses, compute):
    identity = {
        "profile": "driving-hgv",
        "strategy": strategy,
        "origin": [round(origin["latitude"], 6), round(origin["longitude"], 6)],
        "destination": [round(destination["latitude"], 6), round(destination["longitude"], 6)],
    }
    if radiuses is not None:
        identity["radiuses"] = list(radiuses)
    key = cache_key("routes", settings.ORS_BASE_URL, identity)
    return cached("routing", key, settings.ROUTING_CACHE_SECONDS, compute)


def _result(routes, strategy, unavailable):
    distinct = remove_duplicate_routes(routes)
    return RoutingResult(
        routes=tuple(distinct[:REQUESTED_ROUTE_COUNT]),
        strategy=strategy,
        provider_route_count=len(routes),
        duplicates_removed=len(routes) - len(distinct),
        unavailable_options=tuple(unavailable),
    )


def remove_duplicate_routes(routes):
    distinct = []
    for route in routes:
        if any(_same_path(route, kept) for kept in distinct):
            continue
        distinct.append(route)
    return distinct


def _same_path(route, other):
    if route.coordinates == other.coordinates:
        return True
    threshold, tolerance = NEAR_DUPLICATE_SHARED_FRACTION, NEAR_DUPLICATE_TOLERANCE_METERS
    return (
        shared_path_fraction(route.coordinates, other.coordinates, tolerance) >= threshold
        and shared_path_fraction(other.coordinates, route.coordinates, tolerance) >= threshold
    )
