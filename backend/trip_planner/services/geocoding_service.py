import logging
from dataclasses import asdict

from django.conf import settings

from ..constants import AREA_RESULT_TYPES, GEOCODING_CANDIDATE_LIMIT, GEOCODING_RESULT_LIMIT
from ..exceptions import UpstreamError
from ..providers.ors_geocoding import OrsGeocodingProvider, build_search_params
from .caching import cache_key, cached
from .location_ranking import LocationRanker

logger = logging.getLogger(__name__)


class GeocodingService:
    def __init__(self, provider: OrsGeocodingProvider | None = None):
        self.provider = provider or OrsGeocodingProvider()

    def search(self, query: str) -> dict:
        ranker = LocationRanker(query)
        candidates = self._autocomplete(query)
        if ranker.query.has_region and not ranker.exact_settlement(ranker.rank(candidates)):
            candidates = _merge(self._settlements(query), candidates)
        ranked = ranker.rank(candidates)[:GEOCODING_RESULT_LIMIT]
        return {"query": query, "results": [asdict(location) for location in ranked]}

    def _autocomplete(self, query):
        params = build_search_params(query.casefold(), limit=GEOCODING_CANDIDATE_LIMIT)
        key = cache_key("geocode", settings.ORS_BASE_URL, params)
        return cached(
            "geocoding",
            key,
            settings.GEOCODING_CACHE_SECONDS,
            lambda: self.provider.search(query, limit=GEOCODING_CANDIDATE_LIMIT),
        )

    def _settlements(self, query):
        key = cache_key("geocode-place", settings.ORS_BASE_URL, build_search_params(query.casefold()))
        try:
            places = cached("geocoding", key, settings.GEOCODING_CACHE_SECONDS, lambda: self.provider.search_places(query))
        except UpstreamError as error:
            logger.info("place search unavailable, using autocomplete results only: %s", error.error_code)
            return []
        return [place for place in places if place.result_type in AREA_RESULT_TYPES]


def _merge(preferred, others):
    merged, seen = [], set()
    for location in [*preferred, *others]:
        key = location.id or (location.label, round(location.latitude, 5), round(location.longitude, 5))
        if key in seen:
            continue
        seen.add(key)
        merged.append(location)
    return merged
