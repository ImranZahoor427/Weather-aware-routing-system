import math

from ..constants import CHECKPOINT_MERGE_TOLERANCE_METERS, MAX_CHECKPOINTS_PER_ROUTE, SAMPLING_INTERVALS_MILES
from ..domain import Checkpoint, RouteCheckpoints
from ..exceptions import RouteAnalysisError
from ..utils.geodesic import interpolate
from ..utils.units import miles_to_meters

ORIGIN = "origin"
INTERMEDIATE = "intermediate"
DESTINATION = "destination"


def checkpoint_distances(total_meters, interval_miles):
    if interval_miles not in SAMPLING_INTERVALS_MILES:
        raise ValueError("unsupported sampling interval")
    if not math.isfinite(total_meters) or total_meters <= CHECKPOINT_MERGE_TOLERANCE_METERS:
        raise RouteAnalysisError("ZERO_LENGTH_ROUTE", "The route is too short to sample.")
    step = miles_to_meters(interval_miles)
    intermediate = max(0, math.ceil((total_meters - CHECKPOINT_MERGE_TOLERANCE_METERS) / step) - 1)
    if intermediate + 2 > MAX_CHECKPOINTS_PER_ROUTE:
        raise RouteAnalysisError(
            "CHECKPOINT_LIMIT_EXCEEDED",
            f"The route would need more than {MAX_CHECKPOINTS_PER_ROUTE} checkpoints at this interval.",
        )
    return [0.0, *(step * k for k in range(1, intermediate + 1)), total_meters]


def generate_checkpoints(profile, interval_miles):
    targets = checkpoint_distances(profile.total_distance_m, interval_miles)
    coordinates = profile.coordinates
    distances = profile.vertex_distance_m
    arrive, depart = profile.vertex_arrive_s, profile.vertex_depart_s
    last_edge = len(coordinates) - 2

    checkpoints = [Checkpoint(0, ORIGIN, *coordinates[0], 0.0, 0.0, 0)]
    edge = 0
    for index, target in enumerate(targets[1:-1], start=1):
        while edge < last_edge and distances[edge + 1] < target:
            edge += 1
        start_distance, end_distance = distances[edge], distances[edge + 1]
        span = end_distance - start_distance
        fraction = 0.0 if span <= 0 else min(1.0, max(0.0, (target - start_distance) / span))
        latitude, longitude = interpolate(coordinates[edge], coordinates[edge + 1], fraction)
        elapsed = depart[edge] + fraction * (arrive[edge + 1] - depart[edge])
        checkpoints.append(
            Checkpoint(index, INTERMEDIATE, latitude, longitude, target, _clamp(elapsed, profile), edge)
        )
    checkpoints.append(
        Checkpoint(
            len(targets) - 1,
            DESTINATION,
            *coordinates[-1],
            profile.total_distance_m,
            profile.total_duration_s,
            last_edge,
        )
    )
    _verify(checkpoints, profile)
    return RouteCheckpoints(
        sampling_interval_miles=interval_miles,
        checkpoints=tuple(checkpoints),
        eta_method=profile.eta_method,
        distance_method=profile.distance_method,
    )


def _clamp(elapsed, profile):
    return min(max(elapsed, 0.0), profile.total_duration_s)


def _verify(checkpoints, profile):
    previous = None
    for checkpoint in checkpoints:
        values = (checkpoint.latitude, checkpoint.longitude, checkpoint.distance_m, checkpoint.elapsed_s)
        if not all(math.isfinite(value) for value in values):
            raise RouteAnalysisError("NUMERICAL_ERROR", "The route checkpoints could not be calculated.")
        if previous is not None and (
            checkpoint.distance_m <= previous.distance_m or checkpoint.elapsed_s < previous.elapsed_s
        ):
            raise RouteAnalysisError("NUMERICAL_ERROR", "The route checkpoints could not be calculated.")
        previous = checkpoint
    if checkpoints[-1].elapsed_s != profile.total_duration_s:
        raise RouteAnalysisError("NUMERICAL_ERROR", "The route checkpoints could not be calculated.")
