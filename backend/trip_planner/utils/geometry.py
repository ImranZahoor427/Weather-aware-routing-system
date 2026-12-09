import math
from collections import defaultdict

EARTH_RADIUS_MILES = 3958.7613
EARTH_RADIUS_METERS = 6_371_008.8


def haversine_miles(lat1, lon1, lat2, lon2):
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = phi2 - phi1
    d_lambda = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(a)))


def is_valid_coordinate(latitude, longitude):
    for value in (latitude, longitude):
        if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
            return False
    return -90 <= latitude <= 90 and -180 <= longitude <= 180


def wrap_longitude_delta(delta):
    return (delta + 180.0) % 360.0 - 180.0


def to_geojson_linestring(coordinates, precision=6):
    return {
        "type": "LineString",
        "coordinates": [[round(lon, precision), round(lat, precision)] for lat, lon in coordinates],
    }


def _project(coordinates):
    mean_lat = math.radians(sum(lat for lat, _ in coordinates) / len(coordinates))
    scale_x = math.cos(mean_lat) * EARTH_RADIUS_METERS * math.pi / 180
    scale_y = EARTH_RADIUS_METERS * math.pi / 180
    xs, ys = [], []
    unwrapped = coordinates[0][1]
    previous = coordinates[0][1]
    for lat, lon in coordinates:
        unwrapped += wrap_longitude_delta(lon - previous)
        previous = lon
        xs.append(unwrapped * scale_x)
        ys.append(lat * scale_y)
    return xs, ys


def simplify_line(coordinates, tolerance_meters):
    points = list(coordinates)
    if len(points) <= 2 or tolerance_meters <= 0:
        return points
    xs, ys = _project(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    tolerance_sq = tolerance_meters * tolerance_meters
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        ax, ay = xs[first], ys[first]
        ex, ey = xs[last] - ax, ys[last] - ay
        length_sq = ex * ex + ey * ey
        farthest, max_sq = -1, tolerance_sq
        for index in range(first + 1, last):
            px, py = xs[index] - ax, ys[index] - ay
            if length_sq:
                t = (px * ex + py * ey) / length_sq
                t = 0.0 if t < 0 else 1.0 if t > 1 else t
                px -= t * ex
                py -= t * ey
            distance_sq = px * px + py * py
            if distance_sq > max_sq:
                farthest, max_sq = index, distance_sq
        if farthest >= 0:
            keep[farthest] = True
            stack.append((first, farthest))
            stack.append((farthest, last))
    return [point for point, kept in zip(points, keep, strict=True) if kept]


def _project_from(coordinates, mean_lat_rad, reference_lon):
    scale_x = math.cos(mean_lat_rad) * EARTH_RADIUS_METERS * math.pi / 180
    scale_y = EARTH_RADIUS_METERS * math.pi / 180
    points = []
    unwrapped = reference_lon + wrap_longitude_delta(coordinates[0][1] - reference_lon)
    previous = coordinates[0][1]
    for lat, lon in coordinates:
        unwrapped += wrap_longitude_delta(lon - previous)
        previous = lon
        points.append((unwrapped * scale_x, lat * scale_y))
    return points


def _densify(points, step):
    result = [points[0]]
    carry = 0.0
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        length = math.hypot(x2 - x1, y2 - y1)
        position = step - carry
        while position <= length:
            t = position / length
            result.append((x1 + (x2 - x1) * t, y1 + (y2 - y1) * t))
            position += step
        carry = (carry + length) % step if length else carry
    if result[-1] != points[-1]:
        result.append(points[-1])
    return result


def shared_path_fraction(route, other, tolerance_meters):
    if len(route) < 2 or len(other) < 2 or tolerance_meters <= 0:
        return 0.0
    mean_lat = math.radians(sum(lat for lat, _ in (*route, *other)) / (len(route) + len(other)))
    reference_lon = route[0][1]
    samples = _densify(_project_from(route, mean_lat, reference_lon), tolerance_meters * 2)
    targets = _densify(_project_from(other, mean_lat, reference_lon), tolerance_meters / 2)

    cell = tolerance_meters
    grid = defaultdict(list)
    for x, y in targets:
        grid[(math.floor(x / cell), math.floor(y / cell))].append((x, y))
    limit_sq = (tolerance_meters * 1.25) ** 2

    def near(x, y):
        cx, cy = math.floor(x / cell), math.floor(y / cell)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for tx, ty in grid.get((cx + dx, cy + dy), ()):
                    if (tx - x) ** 2 + (ty - y) ** 2 <= limit_sq:
                        return True
        return False

    return sum(near(x, y) for x, y in samples) / len(samples)
