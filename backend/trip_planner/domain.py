from dataclasses import dataclass


@dataclass(frozen=True)
class GeocodedLocation:
    id: str
    label: str
    latitude: float
    longitude: float
    result_type: str | None = None
    city: str | None = None
    region: str | None = None
    country: str | None = None
    country_code: str | None = None
    postal_code: str | None = None
    name: str | None = None
    region_code: str | None = None
    kind: str | None = None
    place_type: str | None = None


@dataclass(frozen=True)
class RouteSpan:
    start_index: int
    end_index: int
    distance_meters: float
    duration_seconds: float


@dataclass(frozen=True)
class RouteSection:
    index: int
    start_index: int
    end_index: int
    distance_meters: float
    duration_seconds: float
    spans: tuple[RouteSpan, ...]


@dataclass(frozen=True)
class RoutingOption:
    id: str
    label: str


@dataclass(frozen=True)
class Route:
    coordinates: tuple[tuple[float, float], ...]
    sections: tuple[RouteSection, ...]
    distance_meters: float
    duration_seconds: float
    option: RoutingOption
    notices: tuple[tuple[int, str], ...] = ()


@dataclass(frozen=True)
class TravelProfile:
    coordinates: tuple[tuple[float, float], ...]
    edge_geodesic_m: tuple[float, ...]
    vertex_distance_m: tuple[float, ...]
    vertex_arrive_s: tuple[float, ...]
    vertex_depart_s: tuple[float, ...]
    total_distance_m: float
    total_duration_s: float
    eta_method: str
    distance_method: str


@dataclass(frozen=True)
class Checkpoint:
    index: int
    kind: str
    latitude: float
    longitude: float
    distance_m: float
    elapsed_s: float
    edge_index: int


@dataclass(frozen=True)
class RouteCheckpoints:
    sampling_interval_miles: int
    checkpoints: tuple[Checkpoint, ...]
    eta_method: str
    distance_method: str


@dataclass(frozen=True)
class LocationForecast:
    latitude: float
    longitude: float
    grid_latitude: float | None = None
    grid_longitude: float | None = None
    elevation_meters: float | None = None
    fetched_at: object = None
    hours: dict = None
    units: dict = None
    unavailable_variables: frozenset = frozenset()
    error_code: str | None = None
