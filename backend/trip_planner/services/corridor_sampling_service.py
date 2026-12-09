import bisect
import math
from dataclasses import dataclass

from ..utils.geodesic import azimuth_degrees, destination, edge_lengths, interpolate
from ..utils.geometry import haversine_miles, is_valid_coordinate

METERS_PER_MILE = 1609.344
SPACING_GROWTH = 1.25
BEARING_WINDOW_MILES = 2.5
MERGE_FACTOR = 0.5
SAMPLING_METHOD = "route_centerline_and_perpendicular_offsets"


class CorridorSamplingError(ValueError):
    pass
@dataclass(frozen=True)
class CorridorSample:
    id: str
    latitude: float
    longitude: float
    route_ids: tuple
    lateral_offset_miles: float


@dataclass(frozen=True)
class Corridor:
    samples: tuple
    route_ids: tuple
    half_width_miles: float
    requested_spacing_miles: float
    spacing_miles: float
    lateral_offsets_miles: tuple
    merge_radius_miles: float
    max_samples: int
    reduced_resolution: bool
    route_sample_counts: dict


def sample_corridor(routes, *, half_width_miles, spacing_miles, max_samples):
    _check_settings(half_width_miles, spacing_miles, max_samples)
    lines = [(route[0], _clean_line(*route[1:])) for route in routes]
    if not lines:
        raise CorridorSamplingError("No route geometry to sample.")
    longest = max(line.total_m for _route_id, line in lines) / METERS_PER_MILE

    spacing = float(spacing_miles)
    while True:
        samples = _samples(lines, half_width_miles, spacing)
        if len(samples) <= max_samples or spacing > longest:
            break
        spacing *= SPACING_GROWTH
    if len(samples) > max_samples:
        raise CorridorSamplingError("The corridor cannot be sampled within the sample limit.")

    counts = {route_id: 0 for route_id, _line in lines}
    for sample in samples:
        for route_id in sample.route_ids:
            counts[route_id] += 1
    return Corridor(
        samples=tuple(samples),
        route_ids=tuple(route_id for route_id, _line in lines),
        half_width_miles=float(half_width_miles),
        requested_spacing_miles=float(spacing_miles),
        spacing_miles=round(spacing, 3),
        lateral_offsets_miles=_offsets(half_width_miles),
        merge_radius_miles=_merge_radius(half_width_miles, spacing),
        max_samples=max_samples,
        reduced_resolution=spacing > spacing_miles,
        route_sample_counts=counts,
    )


def _check_settings(half_width_miles, spacing_miles, max_samples):
    for value in (half_width_miles, spacing_miles):
        if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
            raise CorridorSamplingError("Corridor settings must be finite numbers.")
    if half_width_miles < 0 or spacing_miles <= 0:
        raise CorridorSamplingError("Corridor half-width must be >= 0 and spacing > 0.")
    if isinstance(max_samples, bool) or not isinstance(max_samples, int) or max_samples < 1:
        raise CorridorSamplingError("The sample limit must be a positive integer.")


@dataclass(frozen=True)
class _Line:
    points: tuple
    cumulative_m: tuple
    total_m: float


def _clean_line(coordinates, lengths=None):
    coordinates = tuple(coordinates or ())
    if lengths is not None:
        lengths = tuple(lengths)
        if len(lengths) != max(len(coordinates) - 1, 0) or not all(
            isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value) and value >= 0
            for value in lengths
        ):
            raise CorridorSamplingError("Route edge lengths do not match the geometry.")
    points, cumulative = [], []
    for index, point in enumerate(coordinates):
        if not isinstance(point, tuple | list) or len(point) != 2 or not is_valid_coordinate(*point):
            raise CorridorSamplingError("Route geometry contains an invalid coordinate.")
        point = (float(point[0]), float(point[1]))
        if points and point == points[-1]:
            continue
        if not points:
            cumulative.append(0.0)
        else:
            step = lengths[index - 1] if lengths is not None else edge_lengths((points[-1], point))[0]
            cumulative.append(cumulative[-1] + step)
        points.append(point)
    if not points:
        raise CorridorSamplingError("Route geometry is empty.")
    return _Line(tuple(points), tuple(cumulative), cumulative[-1])


def _point_at(line, distance_m):
    if distance_m <= 0 or len(line.points) == 1:
        return line.points[0]
    if distance_m >= line.total_m:
        return line.points[-1]
    edge = bisect.bisect_right(line.cumulative_m, distance_m) - 1
    start, end = line.cumulative_m[edge], line.cumulative_m[edge + 1]
    fraction = (distance_m - start) / (end - start) if end > start else 0.0
    return interpolate(line.points[edge], line.points[edge + 1], min(1.0, max(0.0, fraction)))


def _bearing_at(line, distance_m):
    window = BEARING_WINDOW_MILES * METERS_PER_MILE
    before = _point_at(line, distance_m - window)
    after = _point_at(line, distance_m + window)
    return azimuth_degrees(before, after)


def _positions(total_m, spacing_m, end_gap_m):
    positions = [0.0]
    step = 1
    while step * spacing_m < total_m - end_gap_m:
        positions.append(step * spacing_m)
        step += 1
    if total_m > 0:
        positions.append(total_m)
    return positions


def _offsets(half_width_miles):
    return (0.0,) if half_width_miles == 0 else (0.0, -float(half_width_miles), float(half_width_miles))


def _merge_radius(half_width_miles, spacing):
    base = min(spacing, half_width_miles) if half_width_miles > 0 else spacing
    return round(base * MERGE_FACTOR, 3)


def _samples(lines, half_width_miles, spacing_miles):
    radius = _merge_radius(half_width_miles, spacing_miles)
    cell_degrees = max(radius / 69.0, 1e-6)
    grid = {}
    accepted = []

    def cell(lat, lon):
        return (math.floor(lat / cell_degrees), math.floor(lon / cell_degrees))

    def find(lat, lon, anchor):
        row, col = cell(lat, lon)
        span = max(1, math.ceil(1 / max(math.cos(math.radians(lat)), 0.05)))
        for d_row in (-1, 0, 1):
            for d_col in range(-span, span + 1):
                for index in grid.get((row + d_row, col + d_col), ()):
                    other = accepted[index]
                    if (other[0], other[1]) == (lat, lon):
                        return index
                    if not anchor and not other[4] and haversine_miles(lat, lon, other[0], other[1]) < radius:
                        return index
        return None

    for route_id, line in lines:
        positions = _positions(line.total_m, spacing_miles * METERS_PER_MILE, radius * METERS_PER_MILE)
        for distance_m in positions:
            endpoint = distance_m in (positions[0], positions[-1])
            centre = _point_at(line, distance_m)
            bearing = _bearing_at(line, distance_m)
            for offset in _offsets(half_width_miles):
                if offset == 0:
                    point = centre
                elif bearing is None:
                    continue
                else:
                    azimuth = bearing + (90.0 if offset > 0 else -90.0)
                    point = destination(centre, azimuth, abs(offset) * METERS_PER_MILE)
                lat, lon = round(point[0], 5), round(point[1], 5)
                anchor = endpoint and offset == 0
                index = find(lat, lon, anchor)
                if index is None:
                    accepted.append([lat, lon, [route_id], offset, anchor])
                    grid.setdefault(cell(lat, lon), []).append(len(accepted) - 1)
                elif route_id not in accepted[index][2]:
                    accepted[index][2].append(route_id)
    return [
        CorridorSample(
            id=f"s{position + 1}",
            latitude=lat,
            longitude=lon,
            route_ids=tuple(route_ids),
            lateral_offset_miles=offset,
        )
        for position, (lat, lon, route_ids, offset, _anchor) in enumerate(accepted)
    ]
