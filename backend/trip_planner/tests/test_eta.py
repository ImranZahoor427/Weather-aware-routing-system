import math
from datetime import UTC, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from trip_planner.exceptions import RouteAnalysisError
from trip_planner.services.eta_service import (
    DISTANCE_PROPORTIONAL,
    SEGMENT_BASED,
    STEP_BASED,
    build_travel_profile,
)
from trip_planner.services.trip_service import eta_iso

from .route_builders import METERS_PER_MILE, equator_points, evenly, make_route, variable_speed_route

MILE = METERS_PER_MILE


def _code(route):
    with pytest.raises(RouteAnalysisError) as raised:
        build_travel_profile(route)
    return raised.value.code


def test_step_timing_gives_each_step_its_own_speed():
    profile = build_travel_profile(variable_speed_route())

    assert profile.eta_method == STEP_BASED
    assert profile.distance_method == "provider_steps"
    assert profile.vertex_depart_s[20] == pytest.approx(5_400.0, abs=1e-6)
    assert profile.vertex_distance_m[20] == pytest.approx(50 * MILE, abs=1e-6)
    assert profile.vertex_depart_s[10] == pytest.approx(2_700.0, abs=1e-6)
    assert profile.vertex_depart_s[30] == pytest.approx(6_300.0, abs=1e-6)
    assert profile.vertex_depart_s[-1] == 7_200.0
    assert profile.vertex_distance_m[-1] == 100 * MILE


def test_profile_is_monotonic():
    profile = build_travel_profile(variable_speed_route())
    distances, arrive, depart = profile.vertex_distance_m, profile.vertex_arrive_s, profile.vertex_depart_s
    assert all(b >= a for a, b in zip(distances, distances[1:]))
    assert all(depart[i] >= arrive[i] for i in range(len(arrive)))
    assert all(arrive[i + 1] >= depart[i] for i in range(len(arrive) - 1))


def test_provider_rounding_is_absorbed_and_totals_match_exactly():
    coordinates = equator_points(evenly(100, 10))
    steps = [(0, 5, 49.8 * MILE, 3_000.0), (5, 10, 49.8 * MILE, 3_000.0)]
    profile = build_travel_profile(make_route(coordinates, steps, distance=100 * MILE, duration=6_024.0))

    assert profile.eta_method == STEP_BASED
    assert profile.vertex_distance_m[-1] == 100 * MILE
    assert profile.vertex_depart_s[-1] == 6_024.0
    assert profile.vertex_depart_s[5] == pytest.approx(3_012.0, abs=1e-6)


def test_stationary_step_is_a_wait_at_its_vertex():
    coordinates = equator_points(evenly(20, 4))
    steps = [(0, 2, 10 * MILE, 600.0), (2, 2, 0.0, 120.0), (2, 4, 10 * MILE, 600.0)]
    profile = build_travel_profile(make_route(coordinates, steps))

    assert profile.vertex_arrive_s[2] == pytest.approx(600.0, abs=1e-6)
    assert profile.vertex_depart_s[2] == pytest.approx(720.0, abs=1e-6)
    assert profile.vertex_depart_s[-1] == 1_320.0


def test_segments_are_used_when_steps_have_a_gap():
    coordinates = equator_points(evenly(100, 10))
    steps = [(0, 4, 40 * MILE, 1_000.0), (5, 10, 60 * MILE, 2_000.0)]
    segments = [(0, 5, 50 * MILE, 1_200.0), (5, 10, 50 * MILE, 1_800.0)]
    profile = build_travel_profile(make_route(coordinates, steps, segments=segments))

    assert profile.eta_method == SEGMENT_BASED
    assert profile.distance_method == "provider_segments"
    assert profile.vertex_depart_s[5] == pytest.approx(1_200.0, abs=1e-6)


def test_segments_are_used_when_steps_overlap():
    coordinates = equator_points(evenly(100, 10))
    steps = [(0, 6, 50 * MILE, 1_500.0), (5, 10, 50 * MILE, 1_500.0)]
    segments = [(0, 10, 100 * MILE, 3_000.0)]
    assert build_travel_profile(make_route(coordinates, steps, segments=segments)).eta_method == SEGMENT_BASED


def test_distance_proportional_when_neither_steps_nor_segments_add_up():
    coordinates = equator_points(evenly(100, 10))
    steps = [(0, 5, 50 * MILE, 1_000.0), (5, 10, 50 * MILE, 1_000.0)]
    segments = [(0, 10, 100 * MILE, 2_000.0)]
    route = make_route(coordinates, steps, distance=100 * MILE, duration=3_000.0, segments=segments)
    profile = build_travel_profile(route)

    assert profile.eta_method == DISTANCE_PROPORTIONAL
    assert profile.distance_method == "provider_total"
    assert profile.vertex_depart_s[5] == pytest.approx(1_500.0, abs=1e-6)


def test_steps_with_distance_but_no_geometry_are_not_trusted():
    coordinates = equator_points([0, 0, 50, 100])
    steps = [(0, 1, 10 * MILE, 300.0), (1, 3, 90 * MILE, 2_700.0)]
    route = make_route(coordinates, steps, distance=100 * MILE, duration=3_000.0,
                       segments=[(0, 3, 100 * MILE, 3_000.0)])
    assert build_travel_profile(route).eta_method == SEGMENT_BASED


def test_geometry_that_disagrees_with_the_provider_distance_is_rejected():
    coordinates = equator_points(evenly(100, 10))
    route = make_route(coordinates, [(0, 10, 100 * MILE, 3_600.0)], distance=120 * MILE)
    assert _code(route) == "GEOMETRY_DISTANCE_MISMATCH"


def test_geometry_within_five_percent_is_accepted():
    coordinates = equator_points(evenly(100, 10))
    route = make_route(coordinates, [(0, 10, 104 * MILE, 3_600.0)])
    assert build_travel_profile(route).vertex_distance_m[-1] == 104 * MILE


@pytest.mark.parametrize("distance", [0.0, -1.0, math.nan, math.inf])
def test_unusable_totals_are_rejected(distance):
    coordinates = equator_points(evenly(10, 2))
    assert _code(make_route(coordinates, [(0, 2, 10 * MILE, 600.0)], distance=distance)) == "INVALID_ROUTE_TOTALS"


def test_zero_duration_is_rejected():
    coordinates = equator_points(evenly(10, 2))
    assert _code(make_route(coordinates, [(0, 2, 10 * MILE, 0.0)])) == "INVALID_ROUTE_TOTALS"


def test_single_point_geometry_is_rejected():
    assert _code(make_route(((0.0, 0.0),), [(0, 0, 10.0, 10.0)])) == "INVALID_GEOMETRY"


def test_out_of_range_coordinates_are_rejected():
    route = make_route(((0.0, 0.0), (95.0, 0.0)), [(0, 1, 10.0, 10.0)])
    assert _code(route) == "INVALID_GEOMETRY"


def test_geometry_without_length_is_rejected():
    route = make_route(((1.0, 1.0), (1.0, 1.0)), [(0, 1, 100.0, 10.0)])
    assert _code(route) == "ZERO_LENGTH_GEOMETRY"


def test_eta_rounds_elapsed_time_to_the_nearest_second():
    departure = datetime(2027, 1, 5, 12, 0, tzinfo=UTC)
    assert eta_iso(departure, 0) == "2027-01-05T12:00:00Z"
    assert eta_iso(departure, 89.4) == "2027-01-05T12:01:29Z"
    assert eta_iso(departure, 89.6) == "2027-01-05T12:01:30Z"


@pytest.mark.parametrize(
    ("departure", "elapsed", "expected"),
    [
        (datetime(2027, 1, 5, 23, 30, tzinfo=UTC), 3_600, "2027-01-06T00:30:00Z"),
        (datetime(2027, 1, 5, 8, 0, tzinfo=UTC), 2 * 86_400 + 7_200, "2027-01-07T10:00:00Z"),
        (datetime(2027, 1, 31, 22, 0, tzinfo=UTC), 14_400, "2027-02-01T02:00:00Z"),
        (datetime(2027, 12, 31, 21, 0, tzinfo=UTC), 18_000, "2028-01-01T02:00:00Z"),
        (datetime(2028, 2, 28, 22, 0, tzinfo=UTC), 7_200, "2028-02-29T00:00:00Z"),
    ],
)
def test_eta_crosses_calendar_boundaries(departure, elapsed, expected):
    assert eta_iso(departure, elapsed) == expected


def test_eta_is_independent_of_the_departure_offset():
    instant = datetime(2027, 6, 1, 14, 0, tzinfo=UTC)
    for offset in (timezone(timedelta(hours=-6)), timezone(timedelta(hours=5, minutes=30)), UTC):
        assert eta_iso(instant.astimezone(offset), 5_400) == "2027-06-01T15:30:00Z"


def test_eta_across_a_spring_forward_change_is_elapsed_time_not_wall_clock():
    chicago = ZoneInfo("America/Chicago")
    departure = datetime(2027, 3, 14, 1, 30, tzinfo=chicago)
    eta = eta_iso(departure, 3_600)
    assert eta == "2027-03-14T08:30:00Z"
    assert datetime.fromisoformat(eta).astimezone(chicago).strftime("%H:%M %Z") == "03:30 CDT"


def test_eta_across_a_fall_back_change_is_elapsed_time_not_wall_clock():
    chicago = ZoneInfo("America/Chicago")
    departure = datetime(2027, 11, 7, 0, 30, tzinfo=chicago)
    eta = eta_iso(departure, 3 * 3_600)
    assert eta == "2027-11-07T08:30:00Z"
    assert datetime.fromisoformat(eta).astimezone(chicago).strftime("%H:%M %Z") == "02:30 CST"


def test_eta_rejects_naive_departures():
    with pytest.raises(ValueError):
        eta_iso(datetime(2027, 1, 5, 12, 0), 60)
