import math

import pytest

from trip_planner.utils.geometry import (
    haversine_miles,
    is_valid_coordinate,
    shared_path_fraction,
    simplify_line,
    to_geojson_linestring,
    wrap_longitude_delta,
)
from trip_planner.utils.units import METERS_PER_MILE, meters_to_miles, miles_to_meters


def test_mile_is_exactly_1609_344_meters():
    assert METERS_PER_MILE == 1609.344
    assert meters_to_miles(1609.344) == 1
    assert meters_to_miles(1_490_252.544) == pytest.approx(926.0)
    assert miles_to_meters(25) == pytest.approx(40_233.6)


def test_geojson_uses_longitude_latitude_order():
    geometry = to_geojson_linestring([(41.8781, -87.6298), (32.7767, -96.797)])

    assert geometry == {"type": "LineString", "coordinates": [[-87.6298, 41.8781], [-96.797, 32.7767]]}


def test_geojson_rounds_to_six_decimals():
    geometry = to_geojson_linestring([(41.123456789, -87.987654321)])
    assert geometry["coordinates"] == [[-87.987654, 41.123457]]


def test_shared_path_fraction_of_identical_and_parallel_lines():
    route = [(41.0, -88.0), (41.0, -87.0)]
    nearby = [(41.0002, -88.0), (41.0002, -87.0)]
    far = [(41.01, -88.0), (41.01, -87.0)]

    assert shared_path_fraction(route, route, 50.0) == pytest.approx(1.0)
    assert shared_path_fraction(route, nearby, 50.0) == pytest.approx(1.0)
    assert shared_path_fraction(route, far, 50.0) == 0.0


def test_shared_path_fraction_is_directional():
    long_route = [(41.0, -88.0), (41.0, -86.0)]
    half = [(41.0, -88.0), (41.0, -87.0)]

    assert shared_path_fraction(half, long_route, 50.0) == pytest.approx(1.0)
    assert shared_path_fraction(long_route, half, 50.0) == pytest.approx(0.5, abs=0.01)


def test_shared_path_fraction_handles_degenerate_lines():
    assert shared_path_fraction([(41.0, -88.0)], [(41.0, -88.0), (41.0, -87.0)], 50.0) == 0.0
    assert shared_path_fraction([(41.0, -88.0), (41.0, -87.0)], [], 50.0) == 0.0


@pytest.mark.parametrize(
    ("lat", "lng", "valid"),
    [
        (0, 0, True),
        (90, 180, True),
        (-90, -180, True),
        (90.0001, 0, False),
        (0, -180.0001, False),
        (math.nan, 0, False),
        (0, math.inf, False),
        (True, 0, False),
        ("41.8", -87.6, False),
        (None, 0, False),
    ],
)
def test_coordinate_validation(lat, lng, valid):
    assert is_valid_coordinate(lat, lng) is valid


def test_longitude_delta_wraps_across_the_antimeridian():
    assert wrap_longitude_delta(-179.5 - 179.5) == pytest.approx(1.0)
    assert wrap_longitude_delta(179.5 - -179.5) == pytest.approx(-1.0)


def test_haversine_is_symmetric_and_plausible():
    chicago_to_detroit = haversine_miles(41.8781, -87.6298, 42.3314, -83.0458)
    assert chicago_to_detroit == pytest.approx(237.6, abs=1.0)
    assert haversine_miles(42.3314, -83.0458, 41.8781, -87.6298) == pytest.approx(chicago_to_detroit)


def test_simplification_keeps_endpoints_and_removes_collinear_points():
    straight = [(40.0, -90.0 + i * 0.001) for i in range(101)]
    simplified = simplify_line(straight, 5.0)
    assert simplified == [straight[0], straight[-1]]


def test_simplification_keeps_real_bends():
    bend = [(40.0, -90.0), (40.0, -89.99), (40.01, -89.99)]
    assert simplify_line(bend, 5.0) == bend


def test_simplification_tolerance_is_in_meters():
    bump = 3 / 111_195
    line = [(40.0, -90.0), (40.0 + bump, -89.995), (40.0, -89.99)]
    assert len(simplify_line(line, 5.0)) == 2
    assert len(simplify_line(line, 1.0)) == 3


def test_simplification_handles_the_antimeridian():
    crossing = [(-17.0, 179.99), (-17.0, 179.995), (-17.0, -179.995), (-17.0, -179.99)]
    assert simplify_line(crossing, 5.0) == [crossing[0], crossing[-1]]
