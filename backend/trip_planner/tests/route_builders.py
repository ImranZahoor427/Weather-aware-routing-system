import math

from trip_planner.domain import Route, RouteSection, RouteSpan, RoutingOption
from trip_planner.utils.geodesic import normalize_longitude

WGS84_A = 6_378_137.0
EQUATOR_M_PER_DEGREE = WGS84_A * math.pi / 180.0
METERS_PER_MILE = 1609.344
OPTION = RoutingOption(id="standard", label="Standard truck route")


def equator_degrees(meters):
    return meters / EQUATOR_M_PER_DEGREE


def equator_points(miles_marks, start_lon=0.0):
    return tuple((0.0, normalize_longitude(start_lon + equator_degrees(mile * METERS_PER_MILE)))
                 for mile in miles_marks)


def evenly(total_miles, count):
    return [total_miles * i / count for i in range(count + 1)]


def make_route(coordinates, steps, *, distance=None, duration=None, segments=None):
    distance = sum(step[2] for step in steps) if distance is None else distance
    duration = sum(step[3] for step in steps) if duration is None else duration
    spans = tuple(RouteSpan(*step) for step in steps)
    if segments is None:
        sections = (RouteSection(0, 0, len(coordinates) - 1, distance, duration, spans),)
    else:
        sections = tuple(
            RouteSection(index, start, end, meters, seconds,
                         tuple(span for span in spans if start <= span.start_index and span.end_index <= end))
            for index, (start, end, meters, seconds) in enumerate(segments)
        )
    return Route(
        coordinates=tuple(coordinates),
        sections=sections,
        distance_meters=distance,
        duration_seconds=duration,
        option=OPTION,
    )


def variable_speed_route():
    first = equator_points(evenly(50, 20))
    second = equator_points([50 + mark for mark in evenly(50, 20)])[1:]
    coordinates = first + second
    half = 50 * METERS_PER_MILE
    steps = [(0, 20, half, 5_400.0), (20, 40, half, 1_800.0)]
    return make_route(coordinates, steps)
