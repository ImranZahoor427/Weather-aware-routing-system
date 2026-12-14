import math
import re
import unicodedata
from datetime import UTC, datetime

from rest_framework.exceptions import ValidationError

from .constants import (
    DEPARTURE_PAST_GRACE,
    LOCATION_KINDS,
    LOCATION_LABEL_MAX_LENGTH,
    LOCATION_QUERY_MAX_LENGTH,
    LOCATION_QUERY_MIN_LENGTH,
    MIN_LOCATION_SEPARATION_MILES,
    ROUTE_SET_ID_LENGTH,
    SAMPLING_INTERVALS_MILES,
    TIMESTAMP_MAX_LENGTH,
)
from .utils.geometry import haversine_miles

_BIDI_CONTROLS = frozenset(chr(code) for code in (*range(0x202A, 0x202F), *range(0x2066, 0x206A)))
_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_ROUTE_SET_ID = re.compile(r"^[A-Za-z0-9_-]{%d}$" % ROUTE_SET_ID_LENGTH)


def require_number(value, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValidationError(f"{label} must be a number.", code="invalid_type")
    try:
        number = float(value)
    except OverflowError:
        raise ValidationError(f"{label} must be a finite number.", code="not_finite") from None
    if not math.isfinite(number):
        raise ValidationError(f"{label} must be a finite number.", code="not_finite")
    return number


def validate_latitude(value):
    latitude = require_number(value, "Latitude")
    if not -90 <= latitude <= 90:
        raise ValidationError("Latitude must be between -90 and 90.", code="out_of_range")
    return latitude


def validate_longitude(value):
    longitude = require_number(value, "Longitude")
    if not -180 <= longitude <= 180:
        raise ValidationError("Longitude must be between -180 and 180.", code="out_of_range")
    return longitude


def validate_flag(value):
    if not isinstance(value, bool):
        raise ValidationError("Must be true or false.", code="invalid_type")
    return value


_RESULT_TYPE = re.compile(r"[a-z_]{1,40}")


def validate_result_type(value):
    if not isinstance(value, str) or not _RESULT_TYPE.fullmatch(value):
        raise ValidationError("Result type must be a short lowercase identifier.", code="invalid")
    return value


def validate_location_kind(value):
    if value not in LOCATION_KINDS:
        raise ValidationError("Location kind is not recognised.", code="invalid")
    return value


def validate_load_weight_lbs(value):
    weight = require_number(value, "Load weight")
    if weight < 0:
        raise ValidationError("Load weight must be non-negative.", code="negative")
    return weight


def validate_sampling_interval(value):
    allowed = ", ".join(str(miles) for miles in SAMPLING_INTERVALS_MILES[:-1]) + f" or {SAMPLING_INTERVALS_MILES[-1]}"
    if isinstance(value, bool) or not isinstance(value, int) or value not in SAMPLING_INTERVALS_MILES:
        raise ValidationError(f"Sampling interval must be {allowed} miles.", code="invalid_choice")
    return value


def parse_departure_time(value, *, now=None):
    example = "for example 2026-12-08T14:00:00-06:00"
    if not isinstance(value, str):
        raise ValidationError(f"Departure time must be an ISO 8601 string, {example}.", code="invalid_type")
    text = value.strip()
    if _DATE_ONLY.match(text):
        raise ValidationError(f"Departure time must include a time of day, {example}.", code="missing_time")
    if len(text) > TIMESTAMP_MAX_LENGTH:
        raise ValidationError(f"Departure time must be a valid ISO 8601 date and time, {example}.", code="invalid")
    try:
        departure = datetime.fromisoformat(text)
    except ValueError:
        raise ValidationError(
            f"Departure time must be a valid ISO 8601 date and time, {example}.", code="invalid"
        ) from None
    if departure.tzinfo is None or departure.utcoffset() is None:
        raise ValidationError(
            "Departure time must include a timezone offset, such as Z or -06:00.", code="missing_timezone"
        )
    now = now or datetime.now(UTC)
    if departure < now - DEPARTURE_PAST_GRACE:
        raise ValidationError("Departure time must not be in the past.", code="in_past")
    return departure


def validate_route_set_id(value):
    if not isinstance(value, str) or not _ROUTE_SET_ID.fullmatch(value):
        raise ValidationError("Route set id is not valid. Find routes again to continue.", code="invalid")
    return value


def is_disallowed_char(char):
    if char.isspace():
        return False
    return unicodedata.category(char) in {"Cc", "Cs", "Co"} or char in _BIDI_CONTROLS


def _clean_text(value, *, label, min_length, max_length):
    if not isinstance(value, str):
        raise ValidationError(f"{label} must be text.", code="invalid_type")
    text = unicodedata.normalize("NFC", value).strip()
    if any(is_disallowed_char(char) for char in text):
        raise ValidationError(f"{label} contains unsupported control characters.", code="control_characters")
    text = " ".join(text.split())
    if not text:
        raise ValidationError(f"{label} must not be empty.", code="blank")
    if len(text) < min_length:
        raise ValidationError(f"{label} must be at least {min_length} characters.", code="min_length")
    if len(text) > max_length:
        raise ValidationError(f"{label} must be at most {max_length} characters.", code="max_length")
    return text


def normalize_location_query(value):
    return _clean_text(
        value, label="Search text", min_length=LOCATION_QUERY_MIN_LENGTH, max_length=LOCATION_QUERY_MAX_LENGTH
    )


def validate_location_label(value):
    return _clean_text(value, label="Location name", min_length=1, max_length=LOCATION_LABEL_MAX_LENGTH)


def ensure_distinct_locations(origin, destination):
    distance = haversine_miles(origin["latitude"], origin["longitude"], destination["latitude"], destination["longitude"])
    if distance < MIN_LOCATION_SEPARATION_MILES:
        raise ValidationError(
            {"destination": ["Destination must be a different location from the origin."]}, code="same_location"
        )
