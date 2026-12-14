from collections.abc import Mapping
from datetime import UTC

from rest_framework import serializers

from .constants import DEFAULT_SAMPLING_INTERVAL_MILES
from .validators import (
    ensure_distinct_locations,
    normalize_location_query,
    parse_departure_time,
    validate_latitude,
    validate_flag,
    validate_load_weight_lbs,
    validate_location_kind,
    validate_location_label,
    validate_longitude,
    validate_result_type,
    validate_route_set_id,
    validate_sampling_interval,
)


class ValidatorField(serializers.Field):
    def __init__(self, parse, **kwargs):
        self.parse = parse
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        return self.parse(data)

    def to_representation(self, value):
        return value


class StrictSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        if isinstance(data, Mapping):
            unknown = sorted(str(key)[:50] for key in data if key not in self.fields)
            if unknown:
                raise serializers.ValidationError({key: ["Unexpected field."] for key in unknown[:10]})
        return super().to_internal_value(data)


class LocationSerializer(StrictSerializer):
    label = ValidatorField(validate_location_label)
    latitude = ValidatorField(validate_latitude)
    longitude = ValidatorField(validate_longitude)
    result_type = ValidatorField(validate_result_type, required=False)
    kind = ValidatorField(validate_location_kind, required=False)


class TripPlanRequestSerializer(StrictSerializer):
    origin = LocationSerializer()
    destination = LocationSerializer()
    departure_time = ValidatorField(parse_departure_time)
    load_weight_lbs = ValidatorField(validate_load_weight_lbs)
    sampling_interval_miles = ValidatorField(validate_sampling_interval, default=DEFAULT_SAMPLING_INTERVAL_MILES)

    def validate(self, attrs):
        ensure_distinct_locations(attrs["origin"], attrs["destination"])
        attrs["departure_time_utc"] = attrs["departure_time"].astimezone(UTC)
        return attrs


class CheckpointRecalculationSerializer(StrictSerializer):
    route_set_id = ValidatorField(validate_route_set_id)
    sampling_interval_miles = ValidatorField(validate_sampling_interval)
    departure_time = ValidatorField(parse_departure_time, required=False)
    load_weight_lbs = ValidatorField(validate_load_weight_lbs, required=False)
    refresh_weather = ValidatorField(validate_flag, required=False, default=False)

    def validate(self, attrs):
        departure = attrs.get("departure_time")
        attrs["departure_time_utc"] = departure.astimezone(UTC) if departure is not None else None
        return attrs


class CorridorForecastSerializer(StrictSerializer):
    route_set_id = ValidatorField(validate_route_set_id)
    load_weight_lbs = ValidatorField(validate_load_weight_lbs, required=False)
    refresh = ValidatorField(validate_flag, required=False, default=False)


class LocationSearchQuerySerializer(serializers.Serializer):
    q = ValidatorField(normalize_location_query)
