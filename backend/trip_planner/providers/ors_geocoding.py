import logging

from rest_framework.exceptions import ValidationError

from ..constants import (
    GEOCODING_LANGUAGE,
    GEOCODING_PLACE_SEARCH_LIMIT,
    GEOCODING_RESULT_LIMIT,
    ORS_AUTOCOMPLETE_PATH,
    ORS_SEARCH_PATH,
)
from ..domain import GeocodedLocation
from ..exceptions import InvalidUpstreamResponse
from ..utils.geometry import is_valid_coordinate
from ..validators import validate_location_label
from .http_client import ProviderHttpClient
from .ors_common import auth_headers, clean_text, ors_client

logger = logging.getLogger(__name__)

CLIENT_NAME = "ors-geocoding"


def build_search_params(query, *, limit=GEOCODING_RESULT_LIMIT):
    return {"text": query, "size": limit, "lang": GEOCODING_LANGUAGE}


class OrsGeocodingProvider:
    def __init__(self, client: ProviderHttpClient | None = None):
        self._client = client

    @property
    def client(self) -> ProviderHttpClient:
        return self._client or ors_client(CLIENT_NAME)

    def search(self, query, *, limit=GEOCODING_RESULT_LIMIT) -> list[GeocodedLocation]:
        headers = auth_headers()
        payload = self.client.get_json(ORS_AUTOCOMPLETE_PATH, params=build_search_params(query, limit=limit), headers=headers)
        return parse_geocode_response(payload, limit=limit)

    def search_places(self, query, *, limit=GEOCODING_PLACE_SEARCH_LIMIT) -> list[GeocodedLocation]:
        headers = auth_headers()
        payload = self.client.get_json(ORS_SEARCH_PATH, params=build_search_params(query, limit=limit), headers=headers)
        return parse_geocode_response(payload, limit=limit)


def parse_geocode_response(payload, *, limit=GEOCODING_RESULT_LIMIT):
    if not isinstance(payload, dict) or not isinstance(payload.get("features"), list):
        logger.warning("provider=%s response has no features list", CLIENT_NAME)
        raise InvalidUpstreamResponse()

    results, seen, skipped = [], set(), 0
    for feature in payload["features"]:
        location = _parse_feature(feature)
        if location is None:
            skipped += 1
            continue
        key = location.id or (location.label, location.latitude, location.longitude)
        if key in seen:
            continue
        seen.add(key)
        results.append(location)
        if len(results) == limit:
            break
    if skipped:
        logger.info("provider=%s skipped %d features without usable coordinates or label", CLIENT_NAME, skipped)
    return results


def _parse_feature(feature):
    if not isinstance(feature, dict):
        return None
    geometry = feature.get("geometry")
    if not isinstance(geometry, dict) or geometry.get("type") != "Point":
        return None
    coordinates = geometry.get("coordinates")
    if not isinstance(coordinates, list) or len(coordinates) < 2:
        return None
    longitude, latitude = coordinates[0], coordinates[1]
    if not is_valid_coordinate(latitude, longitude):
        return None

    properties = feature.get("properties") if isinstance(feature.get("properties"), dict) else {}
    try:
        label = validate_location_label(clean_text(properties.get("label") or properties.get("name"), 200) or "")
    except ValidationError:
        return None

    return GeocodedLocation(
        id=clean_text(properties.get("gid"), 200) or "",
        label=label,
        latitude=float(latitude),
        longitude=float(longitude),
        result_type=clean_text(properties.get("layer"), 40),
        city=clean_text(properties.get("locality"), 100),
        region=clean_text(properties.get("region") or properties.get("county"), 100),
        country=clean_text(properties.get("country"), 100),
        country_code=clean_text(properties.get("country_a"), 3),
        postal_code=clean_text(properties.get("postalcode"), 20),
        name=clean_text(properties.get("name"), 200),
        region_code=clean_text(properties.get("region_a"), 10),
    )
