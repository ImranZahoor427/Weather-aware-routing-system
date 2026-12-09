import math

import pytest

from trip_planner.services.corridor_sampling_service import (
    BEARING_WINDOW_MILES,
    METERS_PER_MILE,
    CorridorSamplingError,
    sample_corridor,
)
from trip_planner.utils.geodesic import distance_meters, interpolate
from trip_planner.utils.geometry import haversine_miles

from .route_builders import equator_points, evenly

SETTINGS = {"half_width_miles": 15, "spacing_miles": 25, "max_samples": 120}


def miles(a, b):
    return distance_meters(a, b) / METERS_PER_MILE


def east_line(total_miles, lat=40.0, start_lon=-100.0, count=40):
    degrees = total_miles * METERS_PER_MILE / (111_320 * math.cos(math.radians(lat)))
    return tuple((lat, start_lon + degrees * i / count) for i in range(count + 1))


def arc(radius_miles=60, center=(40.0, -95.0), count=120):
    meters = radius_miles * METERS_PER_MILE
    from trip_planner.utils.geodesic import destination

    return tuple(destination(center, -90 + 180 * i / count, meters) for i in range(count + 1))


def nearest_road_miles(point, road, steps=40):
    dense = _densified(road, steps)
    return min(haversine_miles(point[0], point[1], lat, lon) for lat, lon in dense)


_DENSE = {}


def _densified(road, steps):
    key = (road, steps)
    if key not in _DENSE:
        _DENSE[key] = [interpolate(start, end, i / steps) for start, end in zip(road, road[1:]) for i in range(steps + 1)]
    return _DENSE[key]


def by_offset(corridor, offset):
    return [sample for sample in corridor.samples if sample.lateral_offset_miles == offset]


def test_samples_follow_the_road_with_endpoints_and_both_sides():
    road = east_line(100)
    corridor = sample_corridor([("route-1", road)], **SETTINGS)
    centre = by_offset(corridor, 0.0)
    assert len(centre) == 5
    assert (centre[0].latitude, centre[0].longitude) == pytest.approx(road[0])
    assert (centre[-1].latitude, centre[-1].longitude) == pytest.approx(road[-1], abs=1e-5)
    for sample in centre:
        assert nearest_road_miles((sample.latitude, sample.longitude), road) < 0.05
    assert len(by_offset(corridor, -15.0)) == 5 and len(by_offset(corridor, 15.0)) == 5
    assert corridor.lateral_offsets_miles == (0.0, -15.0, 15.0)
    assert corridor.reduced_resolution is False
    assert corridor.spacing_miles == 25
    assert corridor.route_sample_counts == {"route-1": 15}


def test_lateral_samples_are_perpendicular_at_the_half_width():
    corridor = sample_corridor([("route-1", east_line(100))], **SETTINGS)
    centre = by_offset(corridor, 0.0)
    left, right = by_offset(corridor, -15.0), by_offset(corridor, 15.0)
    for middle, north, south in zip(centre, left, right, strict=True):
        middle_point = (middle.latitude, middle.longitude)
        assert north.latitude > middle.latitude > south.latitude
        assert miles(middle_point, (north.latitude, north.longitude)) == pytest.approx(15, abs=0.01)
        assert miles(middle_point, (south.latitude, south.longitude)) == pytest.approx(15, abs=0.01)
        assert north.longitude == pytest.approx(middle.longitude, abs=0.01)


def test_curved_road_keeps_offsets_at_the_half_width_from_the_road():
    road = arc(radius_miles=60)
    corridor = sample_corridor([("route-1", road)], **SETTINGS)
    for sample in corridor.samples:
        distance = nearest_road_miles((sample.latitude, sample.longitude), road)
        expected = abs(sample.lateral_offset_miles)
        assert distance == pytest.approx(expected, abs=0.6), sample


def test_duplicate_vertices_change_nothing():
    road = east_line(80)
    doubled = tuple(point for point in road for _ in (0, 1))
    first = sample_corridor([("route-1", road)], **SETTINGS)
    second = sample_corridor([("route-1", doubled)], **SETTINGS)
    assert first.samples == second.samples


def test_short_route_keeps_origin_and_destination():
    road = east_line(3, count=3)
    corridor = sample_corridor([("route-1", road)], **SETTINGS)
    centre = by_offset(corridor, 0.0)
    assert len(centre) == 2
    assert (centre[1].latitude, centre[1].longitude) == pytest.approx(road[-1], abs=1e-5)


def test_single_point_route_has_one_sample_and_no_direction():
    corridor = sample_corridor([("route-1", ((40.0, -100.0), (40.0, -100.0)))], **SETTINGS)
    assert [(s.latitude, s.longitude, s.lateral_offset_miles) for s in corridor.samples] == [(40.0, -100.0, 0.0)]


def test_zero_half_width_samples_the_road_only():
    corridor = sample_corridor([("route-1", east_line(100))], half_width_miles=0, spacing_miles=25, max_samples=120)
    assert {sample.lateral_offset_miles for sample in corridor.samples} == {0.0}
    assert corridor.lateral_offsets_miles == (0.0,)


def test_coordinates_are_valid_and_cross_the_antimeridian():
    road = equator_points(evenly(200, 20), start_lon=179.0)
    corridor = sample_corridor([("route-1", road)], **SETTINGS)
    for sample in corridor.samples:
        assert -90 <= sample.latitude <= 90 and -180 <= sample.longitude < 180
    assert any(sample.longitude < 0 for sample in corridor.samples)
    assert any(sample.longitude > 0 for sample in corridor.samples)


def test_identical_routes_share_every_sample():
    road = east_line(100)
    one = sample_corridor([("route-1", road)], **SETTINGS)
    two = sample_corridor([("route-1", road), ("route-2", road)], **SETTINGS)
    assert len(two.samples) == len(one.samples)
    assert all(sample.route_ids == ("route-1", "route-2") for sample in two.samples)
    assert two.route_sample_counts == {"route-1": 15, "route-2": 15}


def test_overlapping_routes_are_deduplicated_and_keep_their_associations():
    shared = east_line(50, count=20)
    north = shared + tuple((lat + 0.5 * i / 10, lon + 0.5 * i / 10) for i, (lat, lon) in enumerate([shared[-1]] * 10, 1))
    south = shared + tuple((lat - 0.5 * i / 10, lon + 0.5 * i / 10) for i, (lat, lon) in enumerate([shared[-1]] * 10, 1))
    corridor = sample_corridor([("route-1", north), ("route-2", south)], **SETTINGS)
    separate = len(sample_corridor([("route-1", north)], **SETTINGS).samples) + len(
        sample_corridor([("route-2", south)], **SETTINGS).samples
    )
    assert len(corridor.samples) < separate
    both = [sample for sample in corridor.samples if sample.route_ids == ("route-1", "route-2")]
    assert both, "the shared start must be shared"
    assert any(sample.route_ids == ("route-2",) for sample in corridor.samples)
    for sample in corridor.samples:
        assert len(set(sample.route_ids)) == len(sample.route_ids)


def test_samples_never_closer_than_the_merge_radius_except_endpoints():
    roads = [("route-1", east_line(300)), ("route-2", east_line(300, lat=40.05))]
    corridor = sample_corridor(roads, **SETTINGS)
    points = [(s.latitude, s.longitude) for s in corridor.samples]
    ends = {(round(lat, 5), round(lon, 5)) for _id, road in roads for lat, lon in (road[0], road[-1])}
    for i, a in enumerate(points):
        for b in points[i + 1 :]:
            if a in ends or b in ends:
                continue
            assert miles(a, b) >= corridor.merge_radius_miles - 0.01


def test_long_routes_grow_the_spacing_to_stay_within_the_budget():
    roads = [(f"route-{i}", east_line(2000, lat=35.0 + i)) for i in (1, 2, 3)]
    corridor = sample_corridor(roads, **SETTINGS)
    assert len(corridor.samples) <= 120
    assert corridor.reduced_resolution is True
    assert corridor.spacing_miles > 25
    assert corridor.requested_spacing_miles == 25
    for route_id, road in roads:
        centre = [s for s in corridor.samples if route_id in s.route_ids and s.lateral_offset_miles == 0]
        assert (centre[0].latitude, centre[0].longitude) == pytest.approx(road[0])
        assert (centre[-1].latitude, centre[-1].longitude) == pytest.approx(road[-1], abs=1e-5)
        assert len(centre) >= math.floor(2000 / corridor.spacing_miles)


@pytest.mark.parametrize("budget", [20, 45, 120, 300])
def test_sample_count_is_always_bounded(budget):
    roads = [(f"route-{i}", east_line(1500, lat=33.0 + 2 * i)) for i in (1, 2, 3)]
    corridor = sample_corridor(roads, half_width_miles=15, spacing_miles=25, max_samples=budget)
    assert len(corridor.samples) <= budget
    assert corridor.max_samples == budget


def test_spacing_is_unchanged_when_within_the_budget():
    corridor = sample_corridor([("route-1", east_line(200))], **SETTINGS)
    assert corridor.reduced_resolution is False and corridor.spacing_miles == 25


def test_sampling_is_deterministic_with_stable_ids():
    roads = [("route-1", arc()), ("route-2", east_line(150))]
    first = sample_corridor(roads, **SETTINGS)
    second = sample_corridor(roads, **SETTINGS)
    assert first == second
    assert [sample.id for sample in first.samples] == [f"s{i}" for i in range(1, len(first.samples) + 1)]


@pytest.mark.parametrize(
    "road",
    [
        (),
        ((40.0, -100.0), (float("nan"), -99.0)),
        ((40.0, -100.0), (91.0, -99.0)),
        ((40.0, -100.0), (40.0, 181.0)),
        ((40.0, -100.0), (True, -99.0)),
        ((40.0, -100.0), ("40", -99.0)),
        ((40.0, -100.0), (40.0,)),
    ],
)
def test_invalid_geometry_is_rejected(road):
    with pytest.raises(CorridorSamplingError):
        sample_corridor([("route-1", road)], **SETTINGS)


@pytest.mark.parametrize(
    "settings",
    [
        {"half_width_miles": -1, "spacing_miles": 25, "max_samples": 120},
        {"half_width_miles": 15, "spacing_miles": 0, "max_samples": 120},
        {"half_width_miles": float("inf"), "spacing_miles": 25, "max_samples": 120},
        {"half_width_miles": 15, "spacing_miles": 25, "max_samples": 0},
        {"half_width_miles": 15, "spacing_miles": 25, "max_samples": 1.5},
    ],
)
def test_invalid_settings_are_rejected(settings):
    with pytest.raises(CorridorSamplingError):
        sample_corridor([("route-1", east_line(50))], **settings)


def test_no_routes_is_an_error():
    with pytest.raises(CorridorSamplingError):
        sample_corridor([], **SETTINGS)


def test_bearing_window_is_documented_value():
    assert BEARING_WINDOW_MILES == 2.5


def test_precomputed_edge_lengths_give_the_same_corridor():
    from trip_planner.utils.geodesic import edge_lengths

    road = arc()
    doubled = tuple(point for point in road for _ in (0, 1))
    computed = sample_corridor([("route-1", road)], **SETTINGS)
    given = sample_corridor([("route-1", doubled, edge_lengths(doubled))], **SETTINGS)
    assert given.samples == computed.samples


@pytest.mark.parametrize("lengths", [(1.0,), (1.0, -1.0), (1.0, float("nan")), (1.0, True)])
def test_mismatched_edge_lengths_are_rejected(lengths):
    with pytest.raises(CorridorSamplingError):
        sample_corridor([("route-1", ((40.0, -100.0), (40.0, -99.9), (40.0, -99.8)), lengths)], **SETTINGS)
