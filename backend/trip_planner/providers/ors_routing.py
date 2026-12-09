import logging
import re

from ..constants import (
    MAX_ROUTE_POINTS,
    MAX_ROUTE_SEGMENTS,
    MAX_ROUTE_STEPS,
    ORS_ALTERNATIVES_SHARE_FACTOR,
    ORS_ALTERNATIVES_WEIGHT_FACTOR,
    ORS_DIRECTIONS_PATH,
    REQUESTED_ROUTE_COUNT,
)
from ..domain import Route, RouteSection, RouteSpan, RoutingOption
from ..exceptions import InvalidUpstreamResponse, NoRouteFound, UpstreamHttpError
from ..utils.geometry import is_valid_coordinate
from .http_client import ProviderHttpClient
from .ors_common import auth_headers, clean_text, finite_number, index_value, ors_client

logger = logging.getLogger(__name__)

CLIENT_NAME = "ors-directions"
ACCEPT = "application/geo+json, application/json"

STANDARD = RoutingOption("standard", "Standard truck route")
SHORTEST = RoutingOption("shortest", "Shortest distance")
AVOID_HIGHWAYS = RoutingOption("avoid_highways", "Avoids highways")
ROUTE_OPTIONS = (STANDARD, SHORTEST, AVOID_HIGHWAYS)

_OPTION_BODIES = {
    STANDARD.id: {"preference": "recommended"},
    SHORTEST.id: {"preference": "shortest"},
    AVOID_HIGHWAYS.id: {"preference": "recommended", "options": {"avoid_features": ["highways"]}},
}

ERROR_PARAMETER_LIMIT = 2004
ERROR_ROUTE_NOT_FOUND = 2009
ERROR_POINT_NOT_FOUND = 2010
_UNROUTABLE_COORDINATE = re.compile(r"coordinate (\d+)")
UNMATCHED_WAYPOINT = {"origin_not_routable": 0, "destination_not_routable": 1}


class AlternativesNotAvailable(Exception):
    pass
def build_alternatives_body(origin, destination, radiuses=None):
    return {
        **_base_body(origin, destination, radiuses),
        "alternative_routes": {
            "target_count": REQUESTED_ROUTE_COUNT,
            "share_factor": ORS_ALTERNATIVES_SHARE_FACTOR,
            "weight_factor": ORS_ALTERNATIVES_WEIGHT_FACTOR,
        },
    }


def build_option_body(origin, destination, option, radiuses=None):
    return {**_base_body(origin, destination, radiuses), **_OPTION_BODIES[option.id]}


def _base_body(origin, destination, radiuses=None):
    body = {
        "coordinates": [
            [round(origin["longitude"], 6), round(origin["latitude"], 6)],
            [round(destination["longitude"], 6), round(destination["latitude"], 6)],
        ],
        "instructions": True,
        "geometry_simplify": False,
    }
    if radiuses is not None:
        body["radiuses"] = [int(radius) for radius in radiuses]
    return body


class OrsRoutingProvider:
    def __init__(self, client: ProviderHttpClient | None = None):
        self._client = client

    @property
    def client(self) -> ProviderHttpClient:
        return self._client or ors_client(CLIENT_NAME)

    def fetch_alternatives(self, origin, destination, radiuses=None) -> list[Route]:
        body = build_alternatives_body(origin, destination, radiuses)
        routes = parse_routes_response(self._post(body, alternatives=True))
        return [
            _with_option(route, STANDARD if index == 0 else RoutingOption("alternative", f"Alternative route {index}"))
            for index, route in enumerate(routes)
        ]

    def fetch_option(self, origin, destination, option, radiuses=None) -> Route:
        body = build_option_body(origin, destination, option, radiuses)
        routes = parse_routes_response(self._post(body, alternatives=False))
        return _with_option(routes[0], option)

    def _post(self, body, *, alternatives):
        headers = {**auth_headers(), "Accept": ACCEPT}
        try:
            return self.client.post_json(ORS_DIRECTIONS_PATH, json_body=body, headers=headers)
        except UpstreamHttpError as error:
            raise _translate_error(error, alternatives=alternatives) from None


def _translate_error(error, *, alternatives):
    code, message = error.provider_code, error.provider_message or ""
    if code == ERROR_POINT_NOT_FOUND:
        match = _UNROUTABLE_COORDINATE.search(message)
        index = int(match.group(1)) if match else None
        waypoint = {0: "origin", 1: "destination"}.get(index)
        if waypoint is None:
            return NoRouteFound(details={"reason": "no_route"})
        return NoRouteFound(
            f"We couldn't find an accessible truck road near the {waypoint}. Try selecting a nearby street or town.",
            details={"reason": f"{waypoint}_not_routable"},
        )
    if code == ERROR_ROUTE_NOT_FOUND:
        return NoRouteFound(details={"reason": "no_route"})
    if code == ERROR_PARAMETER_LIMIT:
        if alternatives and "alternative" in message.lower():
            return AlternativesNotAvailable()
        return NoRouteFound(details={"reason": "route_too_long"})
    logger.warning("provider=%s HTTP %s provider_code=%s", CLIENT_NAME, error.upstream_status, code)
    return error


def _with_option(route, option):
    return Route(
        coordinates=route.coordinates,
        sections=route.sections,
        distance_meters=route.distance_meters,
        duration_seconds=route.duration_seconds,
        option=option,
        notices=route.notices,
    )


def parse_routes_response(payload):
    if not isinstance(payload, dict) or payload.get("type") != "FeatureCollection":
        raise _invalid("response is not a FeatureCollection")
    features = payload.get("features")
    if not isinstance(features, list):
        raise _invalid("response has no features list")
    if not features:
        raise NoRouteFound(details={"reason": "no_route"})
    return [_parse_feature(feature) for feature in features]


def _parse_feature(feature):
    if not isinstance(feature, dict):
        raise _invalid("route is not an object")
    coordinates = _parse_geometry(feature.get("geometry"))
    properties = feature.get("properties")
    if not isinstance(properties, dict):
        raise _invalid("route has no properties")

    summary = properties.get("summary")
    if not isinstance(summary, dict):
        raise _invalid("route has no summary")
    distance = finite_number(summary.get("distance"), minimum=0)
    duration = finite_number(summary.get("duration"), minimum=0)
    if distance is None or duration is None:
        raise _invalid("route summary lacks distance or duration")

    last_index = len(coordinates) - 1
    bounds = _parse_way_points(properties.get("way_points"), last_index)
    sections = _parse_segments(properties.get("segments"), bounds, last_index)
    return Route(
        coordinates=coordinates,
        sections=sections,
        distance_meters=float(distance),
        duration_seconds=float(duration),
        option=STANDARD,
        notices=_parse_warnings(properties.get("warnings")),
    )


def _parse_geometry(geometry):
    if not isinstance(geometry, dict) or geometry.get("type") != "LineString":
        raise _invalid("route geometry is not a LineString")
    raw = geometry.get("coordinates")
    if not isinstance(raw, list) or len(raw) < 2:
        raise _invalid("route geometry has too few points")
    if len(raw) > MAX_ROUTE_POINTS:
        raise _invalid("route geometry exceeds the point limit")
    points = []
    for position in raw:
        if not isinstance(position, list) or len(position) < 2:
            raise _invalid("route geometry has a malformed position")
        longitude, latitude = position[0], position[1]
        if not is_valid_coordinate(latitude, longitude):
            raise _invalid("route geometry has invalid coordinates")
        points.append((float(latitude), float(longitude)))
    return tuple(points)


def _parse_way_points(raw, last_index):
    if not isinstance(raw, list) or len(raw) < 2 or len(raw) > MAX_ROUTE_SEGMENTS + 1:
        raise _invalid("route has no usable way_points")
    indices = [index_value(value) for value in raw]
    if None in indices or indices[0] != 0 or indices[-1] != last_index:
        raise _invalid("route way_points do not span the geometry")
    if any(later < earlier for earlier, later in zip(indices, indices[1:])):
        raise _invalid("route way_points are not in order")
    return indices


def _parse_segments(raw_segments, bounds, last_index):
    if not isinstance(raw_segments, list) or len(raw_segments) != len(bounds) - 1:
        raise _invalid("route segments do not match its way_points")
    total_steps = sum(len(seg.get("steps") or []) for seg in raw_segments if isinstance(seg, dict))
    if total_steps > MAX_ROUTE_STEPS:
        raise _invalid("route exceeds the step limit")
    return tuple(
        _parse_segment(index, raw, bounds[index], bounds[index + 1], last_index)
        for index, raw in enumerate(raw_segments)
    )


def _parse_segment(index, raw, start, end, last_index):
    if not isinstance(raw, dict):
        raise _invalid("segment is not an object")
    distance = finite_number(raw.get("distance", 0), minimum=0)
    duration = finite_number(raw.get("duration", 0), minimum=0)
    if distance is None or duration is None:
        raise _invalid("segment lacks distance or duration")
    return RouteSection(
        index=index,
        start_index=start,
        end_index=end,
        distance_meters=float(distance),
        duration_seconds=float(duration),
        spans=_parse_steps(raw.get("steps"), start, end),
    )


def _parse_steps(raw_steps, segment_start, segment_end):
    if raw_steps is None:
        return ()
    if not isinstance(raw_steps, list):
        raise _invalid("segment steps are not a list")
    spans, previous_end = [], segment_start
    for step in raw_steps:
        way_points = step.get("way_points") if isinstance(step, dict) else None
        if not isinstance(way_points, list) or len(way_points) != 2:
            raise _invalid("step has no way_points")
        start, end = index_value(way_points[0]), index_value(way_points[1])
        if start is None or end is None or not previous_end <= start <= end <= segment_end:
            raise _invalid("step way_points are out of range")
        previous_end = end
        distance = finite_number(step.get("distance", 0), minimum=0)
        duration = finite_number(step.get("duration", 0), minimum=0)
        if distance is None or duration is None:
            raise _invalid("step lacks distance or duration")
        spans.append(RouteSpan(start, end, float(distance), float(duration)))
    return tuple(spans)


def _parse_warnings(raw_warnings):
    notices = []
    for warning in raw_warnings if isinstance(raw_warnings, list) else []:
        if not isinstance(warning, dict):
            continue
        code = index_value(warning.get("code"))
        message = clean_text(warning.get("message"), 200)
        if code is not None and message:
            notices.append((code, message))
    return tuple(notices)


def _invalid(reason):
    logger.warning("provider=%s invalid response: %s", CLIENT_NAME, reason)
    return InvalidUpstreamResponse()
