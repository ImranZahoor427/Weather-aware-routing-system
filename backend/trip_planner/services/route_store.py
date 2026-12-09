import logging
import secrets
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.core.cache import caches

from ..constants import MAX_STORED_ROUTE_POINTS
from ..domain import TravelProfile
from ..exceptions import RouteDataExpired
from ..utils.datetime_utils import to_utc_iso, utc_now

logger = logging.getLogger(__name__)

CACHE_ALIAS = "route_results"
_SCHEMA = 2


@dataclass(frozen=True)
class StoredRouteSet:
    departure_utc: object
    load_weight_lbs: float
    routes: list


def _key(route_set_id):
    return f"route-set:v{_SCHEMA}:{route_set_id}"


class RouteSetStore:
    def __init__(self, cache_alias: str = CACHE_ALIAS):
        self.cache_alias = cache_alias

    def store(self, entries, departure_utc, load_weight_lbs) -> dict | None:
        points = sum(len(analysis.coordinates) for _, analysis, _ in entries if isinstance(analysis, TravelProfile))
        if points > MAX_STORED_ROUTE_POINTS:
            logger.info("route set not stored: %d geometry points exceed the storage limit", points)
            return None
        route_set_id = secrets.token_urlsafe(24)
        stored = {
            "departure_utc": departure_utc,
            "load_weight_lbs": load_weight_lbs,
            "routes": [
                (
                    route_id,
                    analysis if isinstance(analysis, TravelProfile) else (analysis.code, analysis.message),
                    dict(facts),
                )
                for route_id, analysis, facts in entries
            ],
        }
        seconds = settings.ROUTE_RESULT_CACHE_SECONDS
        try:
            caches[self.cache_alias].set(_key(route_set_id), stored, seconds)
        except OSError:
            logger.warning("route set could not be stored (cache unavailable)")
            return None
        return {"id": route_set_id, "expires_at": to_utc_iso(utc_now() + timedelta(seconds=seconds))}

    def load(self, route_set_id) -> StoredRouteSet:
        try:
            stored = caches[self.cache_alias].get(_key(route_set_id))
        except OSError:
            stored = None
        if not isinstance(stored, dict) or not {"routes", "departure_utc", "load_weight_lbs"} <= stored.keys():
            raise RouteDataExpired()
        return StoredRouteSet(stored["departure_utc"], stored["load_weight_lbs"], stored["routes"])
