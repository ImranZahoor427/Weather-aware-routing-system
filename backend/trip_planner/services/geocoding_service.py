from dataclasses import asdict

from django.conf import settings

from ..constants import BROAD_AREA_RESULT_TYPES
from ..providers.ors_geocoding import OrsGeocodingProvider, build_search_params
from .caching import cache_key, cached


class GeocodingService:
    def __init__(self, provider: OrsGeocodingProvider | None = None):
        self.provider = provider or OrsGeocodingProvider()

    def search(self, query: str) -> dict:
        key = cache_key("geocode", settings.ORS_BASE_URL, build_search_params(query.casefold()))
        locations = cached("geocoding", key, settings.GEOCODING_CACHE_SECONDS, lambda: self.provider.search(query))
        return {"query": query, "results": [asdict(location) for location in precise_first(locations)]}


def precise_first(locations):
    return sorted(locations, key=lambda location: location.result_type in BROAD_AREA_RESULT_TYPES)
