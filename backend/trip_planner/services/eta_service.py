import math

from ..constants import (
    DISTANCE_SUM_ABSOLUTE_METERS,
    GEOMETRY_DISTANCE_TOLERANCE,
    STATIONARY_STEP_MAX_METERS,
    TIMING_SUM_ABSOLUTE_SECONDS,
    TIMING_SUM_RELATIVE_TOLERANCE,
)
from ..domain import TravelProfile
from ..exceptions import RouteAnalysisError
from ..utils.geodesic import edge_lengths
from ..utils.geometry import is_valid_coordinate

STEP_BASED = "step_based"
SEGMENT_BASED = "segment_based"
DISTANCE_PROPORTIONAL = "distance_proportional"

_DISTANCE_METHOD = {
    STEP_BASED: "provider_steps",
    SEGMENT_BASED: "provider_segments",
    DISTANCE_PROPORTIONAL: "provider_total",
}


def build_travel_profile(route):
    coordinates = tuple(route.coordinates)
    _validate_geometry(coordinates)
    total_distance, total_duration = _validate_totals(route.distance_meters, route.duration_seconds)

    geodesic = edge_lengths(coordinates)
    geometry_length = math.fsum(geodesic)
    if not math.isfinite(geometry_length) or geometry_length <= 0:
        raise RouteAnalysisError("ZERO_LENGTH_GEOMETRY", "The route geometry has no length.")
    if abs(geometry_length / total_distance - 1.0) > GEOMETRY_DISTANCE_TOLERANCE:
        raise RouteAnalysisError(
            "GEOMETRY_DISTANCE_MISMATCH",
            "The route geometry does not match the provider's route distance.",
        )

    last = len(coordinates) - 1
    candidates = (
        (STEP_BASED, [(s.start_index, s.end_index, s.distance_meters, s.duration_seconds)
                      for section in route.sections for s in section.spans]),
        (SEGMENT_BASED, [(s.start_index, s.end_index, s.distance_meters, s.duration_seconds)
                         for s in route.sections]),
    )
    for method, blocks in candidates:
        if _blocks_are_trustworthy(blocks, last, geodesic, total_distance, total_duration):
            return _profile(coordinates, geodesic, blocks, total_distance, total_duration, method)
    whole_route = [(0, last, total_distance, total_duration)]
    return _profile(coordinates, geodesic, whole_route, total_distance, total_duration, DISTANCE_PROPORTIONAL)


def _validate_geometry(coordinates):
    if len(coordinates) < 2:
        raise RouteAnalysisError("INVALID_GEOMETRY", "The route geometry has fewer than two points.")
    for point in coordinates:
        if len(point) != 2 or not is_valid_coordinate(point[0], point[1]):
            raise RouteAnalysisError("INVALID_GEOMETRY", "The route geometry has an invalid coordinate.")


def _validate_totals(distance, duration):
    for value in (distance, duration):
        if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value) or value <= 0:
            raise RouteAnalysisError("INVALID_ROUTE_TOTALS", "The route has no usable distance or duration.")
    return float(distance), float(duration)


def _within(total, expected, absolute):
    return abs(total - expected) <= max(TIMING_SUM_RELATIVE_TOLERANCE * expected, absolute)


def _blocks_are_trustworthy(blocks, last, geodesic, total_distance, total_duration):
    if not blocks or blocks[0][0] != 0 or blocks[-1][1] != last:
        return False
    previous_end = 0
    distance_sum = duration_sum = 0.0
    for start, end, distance, duration in blocks:
        if start != previous_end or end < start:
            return False
        if not (math.isfinite(distance) and math.isfinite(duration)) or distance < 0 or duration < 0:
            return False
        if distance > STATIONARY_STEP_MAX_METERS and math.fsum(geodesic[start:end]) == 0.0:
            return False
        previous_end = end
        distance_sum += distance
        duration_sum += duration
    return (
        distance_sum > 0
        and duration_sum > 0
        and _within(distance_sum, total_distance, DISTANCE_SUM_ABSOLUTE_METERS)
        and _within(duration_sum, total_duration, TIMING_SUM_ABSOLUTE_SECONDS)
    )


def _profile(coordinates, geodesic, blocks, total_distance, total_duration, method):
    count = len(coordinates)
    edge_distance = [0.0] * (count - 1)
    edge_time = [0.0] * (count - 1)
    wait = [0.0] * count
    for start, end, distance, duration in blocks:
        length = math.fsum(geodesic[start:end])
        if length == 0.0:
            wait[start] += duration
            continue
        for edge in range(start, end):
            share = geodesic[edge] / length
            edge_distance[edge] = distance * share
            edge_time[edge] = duration * share

    vertex_distance = [0.0] * count
    arrive = [0.0] * count
    depart = [0.0] * count
    for vertex in range(count):
        if vertex > 0:
            vertex_distance[vertex] = vertex_distance[vertex - 1] + edge_distance[vertex - 1]
            arrive[vertex] = depart[vertex - 1] + edge_time[vertex - 1]
        depart[vertex] = arrive[vertex] + wait[vertex]

    if vertex_distance[-1] <= 0 or depart[-1] <= 0:
        raise RouteAnalysisError("NUMERICAL_ERROR", "The route timing could not be calculated.")
    distance_scale = total_distance / vertex_distance[-1]
    time_scale = total_duration / depart[-1]
    vertex_distance = [value * distance_scale for value in vertex_distance]
    arrive = [value * time_scale for value in arrive]
    depart = [value * time_scale for value in depart]
    vertex_distance[-1] = total_distance
    depart[-1] = total_duration
    arrive[-1] = min(arrive[-1], total_duration)

    if not all(math.isfinite(value) for value in (*vertex_distance, *arrive, *depart)):
        raise RouteAnalysisError("NUMERICAL_ERROR", "The route timing could not be calculated.")
    return TravelProfile(
        coordinates=coordinates,
        edge_geodesic_m=tuple(geodesic),
        vertex_distance_m=tuple(vertex_distance),
        vertex_arrive_s=tuple(arrive),
        vertex_depart_s=tuple(depart),
        total_distance_m=total_distance,
        total_duration_s=total_duration,
        eta_method=method,
        distance_method=_DISTANCE_METHOD[method],
    )
