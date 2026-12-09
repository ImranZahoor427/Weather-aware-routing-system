import json
from datetime import UTC, datetime, timedelta, timezone

import pytest
from rest_framework.exceptions import ValidationError

from trip_planner.serializers import LocationSearchQuerySerializer, TripPlanRequestSerializer
from trip_planner.utils.datetime_utils import to_utc_iso
from trip_planner.validators import (
    normalize_location_query,
    parse_departure_time,
    validate_latitude,
    validate_load_weight_lbs,
    validate_longitude,
    validate_sampling_interval,
)

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)


def error_code(exc_info):
    detail = exc_info.value.detail
    return (detail[0] if isinstance(detail, list) else detail).code


@pytest.mark.parametrize("value", [-90, -90.0, 0, 41.8781, 90])
def test_valid_latitudes(value):
    assert validate_latitude(value) == float(value)


@pytest.mark.parametrize("value", [-180, -87.6298, 0, 180.0])
def test_valid_longitudes(value):
    assert validate_longitude(value) == float(value)


@pytest.mark.parametrize(
    ("validator", "value", "code"),
    [
        (validate_latitude, 90.000001, "out_of_range"),
        (validate_latitude, -91, "out_of_range"),
        (validate_longitude, 180.5, "out_of_range"),
        (validate_longitude, -181, "out_of_range"),
        (validate_latitude, float("nan"), "not_finite"),
        (validate_longitude, float("inf"), "not_finite"),
        (validate_latitude, 10**400, "not_finite"),
        (validate_latitude, True, "invalid_type"),
        (validate_longitude, False, "invalid_type"),
        (validate_latitude, "41.8", "invalid_type"),
        (validate_longitude, None, "invalid_type"),
        (validate_latitude, [41.8], "invalid_type"),
    ],
)
def test_invalid_coordinates(validator, value, code):
    with pytest.raises(ValidationError) as exc_info:
        validator(value)
    assert error_code(exc_info) == code


@pytest.mark.parametrize("value", [0, 0.0, 30000, 40000.5, 10_000_000])
def test_valid_load_weights_including_zero_and_no_maximum(value):
    assert validate_load_weight_lbs(value) == float(value)


@pytest.mark.parametrize(
    ("value", "code"),
    [(-1, "negative"), (-0.01, "negative"), (True, "invalid_type"), ("35000", "invalid_type"),
     (float("nan"), "not_finite"), (float("-inf"), "not_finite")],
)
def test_invalid_load_weights(value, code):
    with pytest.raises(ValidationError) as exc_info:
        validate_load_weight_lbs(value)
    assert error_code(exc_info) == code


@pytest.mark.parametrize("value", [10, 25, 50])
def test_valid_sampling_intervals(value):
    assert validate_sampling_interval(value) == value


@pytest.mark.parametrize("value", [0, 5, 20, 30, 100, 25.0, "25", True, None])
def test_invalid_sampling_intervals(value):
    with pytest.raises(ValidationError):
        validate_sampling_interval(value)


def test_departure_keeps_offset_and_converts_to_utc():
    departure = parse_departure_time("2026-12-08T09:30:00-06:00", now=NOW)

    assert departure.utcoffset() == timedelta(hours=-6)
    assert to_utc_iso(departure) == "2026-12-08T15:30:00Z"


def test_departure_accepts_z_suffix():
    assert parse_departure_time("2026-12-08T14:00:00Z", now=NOW).utcoffset() == timedelta(0)


@pytest.mark.parametrize(
    ("value", "code"),
    [
        ("2026-12-08T14:00:00", "missing_timezone"),
        ("2026-12-08", "missing_time"),
        ("2026-13-08T14:00:00Z", "invalid"),
        ("tomorrow at noon", "invalid"),
        ("", "invalid"),
        ("2026-12-08T14:00:00.000000000000000000000000+00:00", "invalid"),
        (1765202400, "invalid_type"),
        (None, "invalid_type"),
    ],
)
def test_invalid_departure_times(value, code):
    with pytest.raises(ValidationError) as exc_info:
        parse_departure_time(value, now=NOW)
    assert error_code(exc_info) == code


def test_past_departure_is_rejected():
    with pytest.raises(ValidationError) as exc_info:
        parse_departure_time("2026-12-08T11:54:00Z", now=NOW)
    assert error_code(exc_info) == "in_past"


def test_departure_within_five_minute_grace_is_accepted():
    assert parse_departure_time("2026-12-08T11:56:00Z", now=NOW)


def test_naive_datetimes_cannot_be_formatted():
    with pytest.raises(ValueError):
        to_utc_iso(datetime(2026, 12, 8, 14, 0))


def test_to_utc_iso_normalizes_offsets():
    value = datetime(2026, 12, 8, 9, 30, 15, 999, tzinfo=timezone(timedelta(hours=-5)))
    assert to_utc_iso(value) == "2026-12-08T14:30:15Z"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("  Chicago  ", "Chicago"),
        ("Saint   Louis,\tMO", "Saint Louis, MO"),
        ("Kansas City,\nMO", "Kansas City, MO"),
        ("São Paulo", "São Paulo"),
        ("Zürich", "Zürich"),
        ("O'Hare International Airport", "O'Hare International Airport"),
        ("Saint-Jean-sur-Richelieu (QC)", "Saint-Jean-sur-Richelieu (QC)"),
        ("東京都", "東京都"),
        ("São Paulo", "São Paulo"),
    ],
)
def test_location_queries_are_normalized_and_international(raw, expected):
    assert normalize_location_query(raw) == expected


@pytest.mark.parametrize(
    ("raw", "code"),
    [
        ("", "blank"),
        ("   \n\t ", "blank"),
        ("A", "min_length"),
        ("x" * 121, "max_length"),
        ("Chi\x00cago", "control_characters"),
        ("Chicago\x1b[31m", "control_characters"),
        ("Detroit" + chr(0x202E) + "evil", "control_characters"),
        (42, "invalid_type"),
        (["Chicago"], "invalid_type"),
    ],
)
def test_invalid_location_queries(raw, code):
    with pytest.raises(ValidationError) as exc_info:
        normalize_location_query(raw)
    assert error_code(exc_info) == code


def test_query_serializer_requires_q():
    serializer = LocationSearchQuerySerializer(data={})
    assert not serializer.is_valid()
    assert "q" in serializer.errors


def test_valid_trip_request(trip_payload):
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert serializer.is_valid(), serializer.errors
    data = serializer.validated_data
    assert data["load_weight_lbs"] == 35000.0
    assert data["departure_time_utc"].tzinfo == UTC


def test_sampling_interval_defaults_to_25(trip_payload):
    del trip_payload["sampling_interval_miles"]
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert serializer.is_valid(), serializer.errors
    assert serializer.validated_data["sampling_interval_miles"] == 25


def test_identical_origin_and_destination_rejected(trip_payload):
    trip_payload["destination"] = {**trip_payload["origin"], "label": "Same place"}
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert not serializer.is_valid()
    assert "destination" in serializer.errors


def test_nearly_identical_points_rejected(trip_payload):
    trip_payload["destination"] = {"label": "Next door", "latitude": 41.8785, "longitude": -87.6298}
    assert not TripPlanRequestSerializer(data=trip_payload).is_valid()


@pytest.mark.parametrize("field", ["origin", "destination", "departure_time", "load_weight_lbs"])
def test_required_fields(trip_payload, field):
    del trip_payload[field]
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert not serializer.is_valid()
    assert field in serializer.errors


def test_nested_location_must_be_an_object(trip_payload):
    trip_payload["origin"] = "Chicago"
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert not serializer.is_valid()
    assert "origin" in serializer.errors


def test_nested_coordinates_are_validated(trip_payload):
    trip_payload["origin"]["latitude"] = 123
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert not serializer.is_valid()
    assert "latitude" in serializer.errors["origin"]


def test_unexpected_fields_rejected(trip_payload):
    trip_payload["gross_vehicle_weight"] = 80000
    trip_payload["origin"]["elevation"] = 180
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert not serializer.is_valid()
    assert serializer.errors["gross_vehicle_weight"] == ["Unexpected field."]


def test_unexpected_location_fields_rejected(trip_payload):
    trip_payload["origin"]["elevation"] = 180
    serializer = TripPlanRequestSerializer(data=trip_payload)

    assert not serializer.is_valid()
    assert serializer.errors["origin"]["elevation"] == ["Unexpected field."]


def test_valid_trip_passes_validation_and_reaches_the_provider(client, trip_payload):
    response = client.post("/api/v1/trips/plan/", trip_payload, format="json")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"


def test_invalid_trip_returns_field_details(client, trip_payload):
    trip_payload["load_weight_lbs"] = -5
    trip_payload["sampling_interval_miles"] = 30
    response = client.post("/api/v1/trips/plan/", trip_payload, format="json")

    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert error["details"]["load_weight_lbs"] == ["Load weight must be non-negative."]
    assert "sampling_interval_miles" in error["details"]


def test_json_nan_is_rejected(client):
    body = '{"load_weight_lbs": NaN}'
    response = client.generic("POST", "/api/v1/trips/plan/", body, content_type="application/json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_body_must_be_an_object(client):
    response = client.post("/api/v1/trips/plan/", json.dumps([1, 2]), content_type="application/json")
    assert response.status_code == 400


def test_location_search_validates_query(client):
    assert client.get("/api/v1/geocoding/search/").status_code == 400
    assert client.get("/api/v1/geocoding/search/", {"q": "x" * 200}).status_code == 400

    response = client.get("/api/v1/geocoding/search/", {"q": " Zürich "})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"
