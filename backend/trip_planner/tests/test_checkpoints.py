import pytest

from trip_planner.constants import MAX_CHECKPOINTS_PER_ROUTE
from trip_planner.exceptions import RouteAnalysisError
from trip_planner.services import checkpoint_service
from trip_planner.services.checkpoint_service import checkpoint_distances, generate_checkpoints
from trip_planner.services.eta_service import build_travel_profile

from .route_builders import (
    METERS_PER_MILE,
    equator_degrees,
    equator_points,
    evenly,
    make_route,
    variable_speed_route,
)

MILE = METERS_PER_MILE


def _straight(total_miles, edges=10, seconds=None, start_lon=0.0):
    coordinates = equator_points(evenly(total_miles, edges), start_lon=start_lon)
    seconds = seconds if seconds is not None else total_miles * 60.0
    return build_travel_profile(make_route(coordinates, [(0, edges, total_miles * MILE, seconds)]))


@pytest.mark.parametrize(
    ("total_miles", "interval", "expected_miles"),
    [
        (100, 25, [0, 25, 50, 75, 100]),
        (110, 25, [0, 25, 50, 75, 100, 110]),
        (60, 50, [0, 50, 60]),
        (30, 10, [0, 10, 20, 30]),
        (24.9, 25, [0, 24.9]),
        (9.99, 10, [0, 9.99]),
    ],
)
def test_targets_are_multiples_of_the_interval_plus_the_destination(total_miles, interval, expected_miles):
    targets = checkpoint_distances(total_miles * MILE, interval)
    assert targets == pytest.approx([mile * MILE for mile in expected_miles], abs=1e-6)


def test_a_sampling_point_within_one_meter_of_the_destination_merges_into_it():
    assert len(checkpoint_distances(50 * MILE + 0.9, 25)) == 3
    assert len(checkpoint_distances(50 * MILE + 1.1, 25)) == 4


def test_unsupported_intervals_are_a_programming_error():
    with pytest.raises(ValueError):
        checkpoint_distances(100 * MILE, 20)


def test_zero_length_route_cannot_be_sampled():
    with pytest.raises(RouteAnalysisError) as raised:
        checkpoint_distances(0.5, 10)
    assert raised.value.code == "ZERO_LENGTH_ROUTE"


def test_checkpoint_limit():
    longest = (MAX_CHECKPOINTS_PER_ROUTE - 1) * 10 * MILE
    assert len(checkpoint_distances(longest, 10)) == MAX_CHECKPOINTS_PER_ROUTE
    with pytest.raises(RouteAnalysisError) as raised:
        checkpoint_distances(longest + 10 * MILE, 10)
    assert raised.value.code == "CHECKPOINT_LIMIT_EXCEEDED"
    assert str(MAX_CHECKPOINTS_PER_ROUTE) in raised.value.message


def test_variable_speed_route_puts_ninety_minutes_on_the_fifty_mile_checkpoint():
    result = generate_checkpoints(build_travel_profile(variable_speed_route()), 50)

    assert [cp.kind for cp in result.checkpoints] == ["origin", "intermediate", "destination"]
    middle = result.checkpoints[1]
    assert middle.distance_m == pytest.approx(50 * MILE)
    assert middle.elapsed_s == pytest.approx(5_400.0, abs=1e-6)
    assert result.checkpoints[-1].elapsed_s == 7_200.0


@pytest.mark.parametrize(
    ("interval", "expected_minutes"),
    [
        (25, [0, 45, 90, 105, 120]),
        (10, [0, 18, 36, 54, 72, 90, 96, 102, 108, 114, 120]),
    ],
)
def test_variable_speed_route_elapsed_times(interval, expected_minutes):
    result = generate_checkpoints(build_travel_profile(variable_speed_route()), interval)
    assert [cp.elapsed_s / 60 for cp in result.checkpoints] == pytest.approx(expected_minutes, abs=1e-6)


def test_checkpoints_are_interpolated_inside_edges_not_snapped_to_vertices():
    coordinates = equator_points([0, 100])
    profile = build_travel_profile(make_route(coordinates, [(0, 1, 100 * MILE, 6_000.0)]))
    result = generate_checkpoints(profile, 25)

    for checkpoint, miles in zip(result.checkpoints, [0, 25, 50, 75, 100], strict=True):
        assert checkpoint.latitude == pytest.approx(0.0, abs=1e-12)
        assert checkpoint.longitude == pytest.approx(equator_degrees(miles * MILE), abs=1e-9)
        assert checkpoint.elapsed_s == pytest.approx(miles * 60.0, abs=1e-6)
    assert [cp.edge_index for cp in result.checkpoints] == [0, 0, 0, 0, 0]


def test_origin_and_destination_are_the_route_endpoints():
    profile = _straight(37)
    result = generate_checkpoints(profile, 10)
    assert (result.checkpoints[0].latitude, result.checkpoints[0].longitude) == profile.coordinates[0]
    assert (result.checkpoints[-1].latitude, result.checkpoints[-1].longitude) == profile.coordinates[-1]
    assert result.checkpoints[-1].distance_m == profile.total_distance_m
    assert [cp.index for cp in result.checkpoints] == list(range(len(result.checkpoints)))


def test_short_route_has_origin_and_destination_only():
    result = generate_checkpoints(_straight(8), 10)
    assert [cp.kind for cp in result.checkpoints] == ["origin", "destination"]


def test_distances_increase_and_elapsed_times_never_decrease():
    for interval in (10, 25, 50):
        checkpoints = generate_checkpoints(build_travel_profile(variable_speed_route()), interval).checkpoints
        assert all(b.distance_m > a.distance_m for a, b in zip(checkpoints, checkpoints[1:]))
        assert all(b.elapsed_s >= a.elapsed_s for a, b in zip(checkpoints, checkpoints[1:]))


def test_checkpoint_on_a_waiting_vertex_uses_the_arrival_time():
    coordinates = equator_points(evenly(50, 2))
    steps = [(0, 1, 25 * MILE, 1_500.0), (1, 1, 0.0, 300.0), (1, 2, 25 * MILE, 1_500.0)]
    result = generate_checkpoints(build_travel_profile(make_route(coordinates, steps)), 25)
    assert [cp.elapsed_s for cp in result.checkpoints] == pytest.approx([0.0, 1_500.0, 3_300.0], abs=1e-6)


def test_route_across_the_antimeridian_has_valid_longitudes():
    profile = _straight(100, start_lon=179.5)
    result = generate_checkpoints(profile, 25)
    for checkpoint, miles in zip(result.checkpoints[1:-1], [25, 50, 75], strict=True):
        expected = 179.5 + equator_degrees(miles * MILE)
        expected = expected - 360 if expected >= 180 else expected
        assert -180 <= checkpoint.longitude < 180
        assert checkpoint.longitude == pytest.approx(expected, abs=1e-9)


def test_methods_are_reported_with_the_result():
    result = generate_checkpoints(build_travel_profile(variable_speed_route()), 25)
    assert (result.eta_method, result.distance_method, result.sampling_interval_miles) == (
        "step_based", "provider_steps", 25)


def test_one_forward_pass_interpolates_once_per_intermediate_checkpoint(monkeypatch):
    calls = []
    real = checkpoint_service.interpolate
    monkeypatch.setattr(checkpoint_service, "interpolate", lambda *args: calls.append(args) or real(*args))
    profile = _straight(500, edges=5_000)

    result = generate_checkpoints(profile, 10)

    assert len(result.checkpoints) == 51
    assert len(calls) == 49
    edges = [cp.edge_index for cp in result.checkpoints]
    assert edges == sorted(edges)


def test_generation_is_deterministic():
    profile = build_travel_profile(variable_speed_route())
    assert generate_checkpoints(profile, 10) == generate_checkpoints(profile, 10)
