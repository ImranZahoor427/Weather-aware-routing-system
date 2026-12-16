import re
import unicodedata
from dataclasses import replace

from ..constants import BROAD_AREA_RESULT_TYPES

_LAYER_TYPES = {
    "locality": ("settlement", "Settlement"),
    "localadmin": ("settlement", "Municipality"),
    "borough": ("settlement", "District"),
    "macrohood": ("settlement", "Neighbourhood"),
    "neighbourhood": ("settlement", "Neighbourhood"),
    "postalcode": ("settlement", "Postal code"),
    "street": ("street", "Street"),
    "address": ("address", "Address"),
    "venue": ("place", "Place"),
    "county": ("region", "County"),
    "macrocounty": ("region", "Region"),
    "region": ("region", "State or region"),
    "macroregion": ("region", "Region"),
    "country": ("region", "Country"),
    "dependency": ("region", "Country"),
    "empire": ("region", "Region"),
    "continent": ("region", "Region"),
    "ocean": ("feature", "Ocean"),
    "marinearea": ("feature", "Water"),
}

_FEATURE_SUFFIXES = {
    "lake": "Lake",
    "lakes": "Lake",
    "pond": "Pond",
    "reservoir": "Reservoir",
    "river": "River",
    "creek": "Creek",
    "stream": "Stream",
    "dam": "Dam",
    "falls": "Waterfall",
    "glacier": "Glacier",
    "mountain": "Mountain",
    "mountains": "Mountain range",
    "peak": "Peak",
    "butte": "Butte",
    "ridge": "Ridge",
    "hill": "Hill",
    "canyon": "Canyon",
    "gulch": "Gulch",
    "mine": "Mine",
    "forest": "Forest",
    "wilderness": "Wilderness",
    "island": "Island",
    "bay": "Bay",
}
_FEATURE_PREFIXES = {"lake": "Lake", "mount": "Mountain"}

_ABBREVIATIONS = {"st": "saint", "ste": "sainte", "ft": "fort", "mt": "mount"}
_ADMIN_PREFIXES = ("city of ", "town of ", "village of ", "township of ")
_WORD = re.compile(r"[^\W_]+")

KIND_ORDER = {"settlement": 0, "street": 1, "address": 2, "place": 3, "region": 4, "feature": 5}
LAYER_ORDER = {"locality": 0, "borough": 1, "localadmin": 2, "neighbourhood": 3, "macrohood": 3, "postalcode": 4}


def normalize_name(text):
    if not text:
        return ""
    text = unicodedata.normalize("NFKD", text.casefold())
    text = "".join(char for char in text if not unicodedata.combining(char))
    words = [_ABBREVIATIONS.get(word, word) for word in _WORD.findall(text)]
    name = " ".join(words)
    for prefix in _ADMIN_PREFIXES:
        if name.startswith(prefix):
            return name[len(prefix):]
    return name


def _normalize_region(text):
    return " ".join(_WORD.findall(unicodedata.normalize("NFKD", (text or "").casefold())))


def classify(location):
    kind, place_type = _LAYER_TYPES.get(location.result_type or "", ("place", "Place"))
    if location.result_type == "venue":
        words = normalize_name(location.name or location.label.split(",")[0]).split()
        if words and words[-1] in _FEATURE_SUFFIXES:
            kind, place_type = "feature", _FEATURE_SUFFIXES[words[-1]]
        elif len(words) > 1 and words[0] in _FEATURE_PREFIXES:
            kind, place_type = "feature", _FEATURE_PREFIXES[words[0]]
    elif location.result_type in BROAD_AREA_RESULT_TYPES and kind == "settlement":
        kind = "region"
    return replace(location, kind=kind, place_type=place_type)


class LocationQuery:
    def __init__(self, text):
        name, _, rest = text.partition(",")
        self.name = normalize_name(name)
        self.region = _normalize_region(rest.split(",")[0]) if rest else ""

    @property
    def has_region(self):
        return len(self.region) >= 2 and len(self.name) >= 2

    def name_match(self, location):
        candidate = normalize_name(location.name or location.label.split(",")[0])
        if not self.name or not candidate:
            return 0
        if candidate == self.name:
            return 2
        if candidate.startswith(self.name):
            return 1
        # No shared wording at all: the provider matched another name for the place, such as
        # Munich for "München" or Vienna for "Wien", so it counts as a match like a prefix does.
        # A result sharing only the first word ("Cheyenne" for "Cheyenne Card") stays a weaker match.
        if candidate.split()[0] != self.name.split()[0] and not self.name.startswith(candidate):
            return 1
        return 0

    def region_match(self, location):
        if not self.region:
            return False
        names = (location.region, location.country)
        codes = (location.region_code, location.country_code)
        return any(_normalize_region(value).startswith(self.region) for value in names if value) or any(
            _normalize_region(value) == self.region for value in codes if value
        )


class LocationRanker:
    def __init__(self, query):
        self.query = LocationQuery(query)

    def rank(self, locations):
        classified = [classify(location) for location in locations]
        order = sorted(range(len(classified)), key=lambda index: self._sort_key(classified[index], index))
        return [classified[index] for index in order]

    def exact_settlement(self, locations):
        return any(
            location.kind == "settlement"
            and self.query.name_match(location) == 2
            and (not self.query.region or self.query.region_match(location))
            for location in locations
        )

    def _sort_key(self, location, index):
        match = self.query.name_match(location)
        unsuitable = location.kind in ("feature", "region") and match < 2
        if match and location.kind == "settlement":
            group = 0
        elif match:
            group = 1
        else:
            group = 2
        return (
            unsuitable,
            not self.query.region_match(location) if self.query.region else False,
            group,
            -match,
            KIND_ORDER.get(location.kind, 3),
            LAYER_ORDER.get(location.result_type, 5),
            index,
        )
