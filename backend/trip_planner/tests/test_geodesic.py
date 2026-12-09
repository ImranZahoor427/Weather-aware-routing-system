import math

import pytest

from trip_planner.utils.geodesic import distance_meters, edge_lengths, interpolate, normalize_longitude

from .route_builders import EQUATOR_M_PER_DEGREE

MERIDIAN_ARC_0_TO_1_DEG = 110_574.389


def test_equator_distance_is_semi_major_axis_times_angle():
    assert distance_meters((0.0, 0.0), (0.0, 1.0)) == pytest.approx(EQUATOR_M_PER_DEGREE, abs=1e-6)
    assert distance_meters((0.0, 10.0), (0.0, 12.5)) == pytest.approx(2.5 * EQUATOR_M_PER_DEGREE, abs=1e-6)


def test_meridian_distance_matches_the_ellipsoid_not_a_sphere():
    assert distance_meters((0.0, 0.0), (1.0, 0.0)) == pytest.approx(MERIDIAN_ARC_0_TO_1_DEG, abs=0.01)


def test_distance_is_symmetric_and_zero_for_identical_points():
    a, b = (41.8781, -87.6298), (42.3314, -83.0458)
    assert distance_meters(a, b) == pytest.approx(distance_meters(b, a), abs=1e-6)
    assert distance_meters(a, a) == 0.0


def test_edge_lengths_has_one_value_per_edge_and_zero_for_repeated_points():
    points = [(0.0, 0.0), (0.0, 1.0), (0.0, 1.0), (0.0, 3.0)]
    lengths = edge_lengths(points)
    assert len(lengths) == 3
    assert lengths[0] == pytest.approx(EQUATOR_M_PER_DEGREE, abs=1e-6)
    assert lengths[1] == 0.0
    assert lengths[2] == pytest.approx(2 * EQUATOR_M_PER_DEGREE, abs=1e-6)


@pytest.mark.parametrize("fraction", [0.0, 0.1, 0.25, 0.5, 0.9, 1.0])
def test_interpolation_along_the_equator_is_linear_in_longitude(fraction):
    lat, lon = interpolate((0.0, 10.0), (0.0, 12.0), fraction)
    assert lat == pytest.approx(0.0, abs=1e-12)
    assert lon == pytest.approx(10.0 + 2.0 * fraction, abs=1e-9)


def test_interpolated_point_splits_the_geodesic_in_the_requested_ratio():
    start, end = (41.8781, -87.6298), (42.3314, -83.0458)
    point = interpolate(start, end, 0.3)
    total = distance_meters(start, end)
    assert distance_meters(start, point) == pytest.approx(0.3 * total, rel=1e-9)
    assert distance_meters(point, end) == pytest.approx(0.7 * total, rel=1e-9)


def test_interpolation_across_the_antimeridian_stays_in_range():
    start, end = (0.0, 179.5), (0.0, -179.5)
    assert distance_meters(start, end) == pytest.approx(EQUATOR_M_PER_DEGREE, abs=1e-6)
    lat, lon = interpolate(start, end, 0.5)
    assert lat == pytest.approx(0.0, abs=1e-12)
    assert lon == -180.0 or lon == pytest.approx(-180.0, abs=1e-9)
    _, lon = interpolate(start, end, 0.75)
    assert lon == pytest.approx(-179.75, abs=1e-9)


@pytest.mark.parametrize("fraction", [-0.01, 1.01, math.nan, math.inf])
def test_interpolation_rejects_fractions_outside_the_edge(fraction):
    with pytest.raises(ValueError):
        interpolate((0.0, 0.0), (0.0, 1.0), fraction)


@pytest.mark.parametrize(
    ("longitude", "expected"),
    [(0.0, 0.0), (179.0, 179.0), (180.0, -180.0), (-180.0, -180.0), (190.0, -170.0), (-190.0, 170.0), (540.0, -180.0)],
)
def test_longitudes_are_normalized_to_the_half_open_range(longitude, expected):
    assert normalize_longitude(longitude) == pytest.approx(expected, abs=1e-12)
