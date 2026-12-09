import math

from geographiclib.geodesic import Geodesic

_WGS84 = Geodesic.WGS84
_DISTANCE = Geodesic.DISTANCE
_AZIMUTH = Geodesic.AZIMUTH
_DIRECT_CAPS = Geodesic.LATITUDE | Geodesic.LONGITUDE
_LINE_CAPS = Geodesic.LATITUDE | Geodesic.LONGITUDE | Geodesic.DISTANCE_IN | Geodesic.LONG_UNROLL


def distance_meters(start, end):
    if start == end:
        return 0.0
    return _WGS84.Inverse(start[0], start[1], end[0], end[1], _DISTANCE)["s12"]


def edge_lengths(coordinates):
    return [distance_meters(start, end) for start, end in zip(coordinates, coordinates[1:])]


def interpolate(start, end, fraction):
    if not 0.0 <= fraction <= 1.0 or not math.isfinite(fraction):
        raise ValueError("fraction must be within [0, 1]")
    if fraction == 0.0 or start == end:
        return start
    if fraction == 1.0:
        return end
    line = _WGS84.InverseLine(start[0], start[1], end[0], end[1], _LINE_CAPS)
    position = line.Position(fraction * line.s13, _LINE_CAPS)
    return position["lat2"], normalize_longitude(position["lon2"])


def azimuth_degrees(start, end):
    if start == end:
        return None
    return _WGS84.Inverse(start[0], start[1], end[0], end[1], _AZIMUTH)["azi1"]


def destination(start, azimuth, distance):
    if not math.isfinite(azimuth) or not math.isfinite(distance) or distance < 0:
        raise ValueError("azimuth and distance must be finite; distance non-negative")
    if distance == 0:
        return start
    position = _WGS84.Direct(start[0], start[1], azimuth, distance, _DIRECT_CAPS)
    return position["lat2"], normalize_longitude(position["lon2"])


def normalize_longitude(longitude):
    wrapped = math.remainder(longitude, 360.0)
    return -180.0 if wrapped == 180.0 else wrapped
