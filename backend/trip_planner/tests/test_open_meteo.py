import json
import math
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from trip_planner.exceptions import InvalidUpstreamResponse, UpstreamRateLimited, UpstreamTimeout, UpstreamUnavailable
from trip_planner.providers import open_meteo

from .weather_fixtures import UNITS, forecast_payload, hours_between, location_item, request_locations

START = datetime(2027, 1, 5, 0, tzinfo=UTC)
END = datetime(2027, 1, 5, 23, tzinfo=UTC)
CHICAGO = (41.8781, -87.6298)
DETROIT = (42.3314, -83.0458)


def reply(payload, status=200, headers=None):
    return lambda request: httpx.Response(status, json=payload, headers=headers)


def test_request_uses_the_documented_endpoint_and_parameters(mock_weather):
    open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO, DETROIT], START, END)

    (request,) = mock_weather.requests
    assert request.method == "GET"
    assert str(request.url).startswith("https://api.open-meteo.com/v1/forecast?")
    latitudes, longitudes, query = request_locations(request)
    assert latitudes == [41.8781, 42.3314] and longitudes == [-87.6298, -83.0458]
    assert {key: values[0] for key, values in query.items() if key not in ("latitude", "longitude")} == {
        "hourly": "wind_speed_10m,rain,showers,snowfall,weather_code",
        "wind_speed_unit": "mph",
        "precipitation_unit": "mm",
        "timezone": "GMT",
        "start_hour": "2027-01-05T00:00",
        "end_hour": "2027-01-05T23:00",
    }
    assert "apikey" not in query and "precipitation" not in query["hourly"][0].split(",")
    assert "Authorization" not in request.headers


@pytest.mark.parametrize(
    "locations", [[], [(91.0, 0.0)], [(0.0, 181.0)], [(math.nan, 0.0)]]
)
def test_invalid_locations_are_never_sent(mock_weather, locations):
    with pytest.raises(ValueError):
        open_meteo.OpenMeteoProvider().fetch_hourly(locations, START, END)
    assert mock_weather.requests == []


def test_window_must_be_whole_ordered_hours():
    with pytest.raises(ValueError):
        open_meteo.build_params([CHICAGO], END, START)
    with pytest.raises(ValueError):
        open_meteo.build_params([CHICAGO], START + timedelta(minutes=30), END)


def test_single_location_response_is_an_object(mock_weather):
    (series,) = open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert len(series.times) == 24
    assert series.times[0] == START and series.times[-1] == END
    assert all(moment.tzinfo is UTC for moment in series.times)
    assert (series.requested_latitude, series.requested_longitude) == CHICAGO
    assert (series.grid_latitude, series.grid_longitude) == (41.8881, -87.6198)
    assert series.units["wind_speed_10m"] == "mp/h"
    assert series.values["wind_speed_10m"][8] == 12.0


def test_multi_location_response_keeps_request_order(mock_weather):
    mock_weather.weather = lambda lat, lon, hour: {"wind_speed_10m": lat, "rain": 0.0, "showers": 0.0, "snowfall": 0.0}
    first, second = open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO, DETROIT], START, END)
    assert first.values["wind_speed_10m"][0] == CHICAGO[0]
    assert second.values["wind_speed_10m"][0] == DETROIT[0]
    assert second.requested_latitude == DETROIT[0]


def test_wrong_location_count_is_rejected(mock_weather):
    mock_weather.handler = reply(forecast_payload([CHICAGO[0]], [CHICAGO[1]], START, END))
    with pytest.raises(InvalidUpstreamResponse):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO, DETROIT], START, END)


def test_swapped_location_ids_are_rejected(mock_weather):
    items = forecast_payload([CHICAGO[0], DETROIT[0]], [CHICAGO[1], DETROIT[1]], START, END)
    items[0]["location_id"], items[1]["location_id"] = 1, 0
    mock_weather.handler = reply(items)
    with pytest.raises(InvalidUpstreamResponse):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO, DETROIT], START, END)


def test_a_grid_cell_far_from_the_checkpoint_is_rejected(mock_weather):
    mock_weather.handler = reply(location_item(0, *CHICAGO, hours_between(START, END), grid_offset=1.0))
    with pytest.raises(InvalidUpstreamResponse):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)


@pytest.mark.parametrize(
    "corrupt",
    [
        lambda item: item.update(utc_offset_seconds=3600),
        lambda item: item.pop("hourly"),
        lambda item: item["hourly"].update(time="2027-01-05T00:00"),
        lambda item: item["hourly"]["time"].__setitem__(1, "2027-01-05T03:00"),
        lambda item: item["hourly"]["time"].__setitem__(0, "yesterday"),
        lambda item: item["hourly"]["time"].__setitem__(0, "2027-01-05T00:30"),
        lambda item: item["hourly"].update(time=[f"2027-01-04T{h:02d}:00" for h in range(24)]),
        lambda item: item.update(latitude="41.8"),
        lambda item: item["hourly_units"].update(time="unixtime"),
    ],
)
def test_malformed_responses_are_rejected(mock_weather, corrupt):
    item = location_item(0, *CHICAGO, hours_between(START, END))
    corrupt(item)
    mock_weather.handler = reply(item)
    with pytest.raises(InvalidUpstreamResponse):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)


def test_invalid_json_and_content_type_are_rejected(mock_weather):
    mock_weather.handler = lambda request: httpx.Response(200, content=b"{not json", headers={"Content-Type": "application/json"})
    with pytest.raises(InvalidUpstreamResponse):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    mock_weather.handler = lambda request: httpx.Response(200, content=b"<html>", headers={"Content-Type": "text/html"})
    with pytest.raises(InvalidUpstreamResponse):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)


def test_bad_values_become_missing_measurements_not_zero(mock_weather):
    item = location_item(0, *CHICAGO, hours_between(START, END))
    item["hourly"]["wind_speed_10m"][0] = None
    item["hourly"]["wind_speed_10m"][1] = -3.0
    item["hourly"]["rain"][2] = "0.4"
    item["hourly"]["snowfall"][3] = True
    mock_weather.handler = lambda request: httpx.Response(
        200, content=json.dumps(item).replace('"wind_speed_10m": [null', '"wind_speed_10m": [NaN').encode(),
        headers={"Content-Type": "application/json"},
    )
    (series,) = open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert series.values["wind_speed_10m"][:2] == (None, None)
    assert series.values["rain"][2] is None
    assert series.values["snowfall"][3] is None
    assert series.values["rain"][0] == 0.0
    assert series.invalid_value_count == 4


@pytest.mark.parametrize(
    ("change", "variable"),
    [
        (lambda item: item["hourly_units"].update(rain="furlongs"), "rain"),
        (lambda item: item["hourly_units"].pop("snowfall"), "snowfall"),
        (lambda item: item["hourly"].pop("showers"), "showers"),
        (lambda item: item["hourly"]["wind_speed_10m"].pop(), "wind_speed_10m"),
    ],
)
def test_unusable_variables_are_marked_unavailable_and_others_kept(mock_weather, change, variable):
    item = location_item(0, *CHICAGO, hours_between(START, END))
    change(item)
    mock_weather.handler = reply(item)
    (series,) = open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert series.unavailable == {variable}
    assert set(series.values[variable]) == {None}
    others = {"wind_speed_10m", "rain", "showers", "snowfall"} - {variable}
    assert all(series.values[name][0] is not None for name in others)


def test_inch_and_kmh_units_are_accepted_as_returned(mock_weather):
    units = dict(UNITS, wind_speed_10m="km/h", rain="inch", showers="inch", snowfall="inch")
    mock_weather.handler = reply(location_item(0, *CHICAGO, hours_between(START, END), units=units))
    (series,) = open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert series.units["rain"] == "inch" and series.unavailable == frozenset()


def test_a_shorter_series_at_the_horizon_is_accepted(mock_weather):
    mock_weather.last_available_hour = START + timedelta(hours=5)
    (series,) = open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert len(series.times) == 6


def test_window_outside_the_forecast_range_is_reported_as_such(mock_weather):
    mock_weather.handler = reply(
        {"error": True, "reason": "Parameter 'start_hour' is out of allowed range from 2026-09-06 to 2026-12-23"},
        status=400,
    )
    with pytest.raises(open_meteo.ForecastWindowRejected):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)


def test_rate_limit_is_mapped_and_short_retry_after_is_honoured(mock_weather):
    responses = iter([httpx.Response(429, json={"error": True, "reason": "Minutely API request limit exceeded"},
                                     headers={"Retry-After": "1"})])
    mock_weather.handler = lambda request: next(responses, None) or httpx.Response(
        200, json=forecast_payload([CHICAGO[0]], [CHICAGO[1]], START, END)
    )
    (series,) = open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert len(mock_weather.requests) == 2 and len(series.times) == 24

    mock_weather.requests.clear()
    mock_weather.handler = reply({"error": True, "reason": "Daily API request limit exceeded"}, status=429)
    with pytest.raises(UpstreamRateLimited):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert len(mock_weather.requests) == 1


def test_server_errors_are_retried_a_bounded_number_of_times(mock_weather):
    mock_weather.handler = reply({"error": True, "reason": "busy"}, status=503)
    with pytest.raises(UpstreamUnavailable):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert len(mock_weather.requests) == 3


def test_read_timeouts_are_not_retried(mock_weather):
    mock_weather.handler = httpx.ReadTimeout("slow")
    with pytest.raises(UpstreamTimeout):
        open_meteo.OpenMeteoProvider().fetch_hourly([CHICAGO], START, END)
    assert len(mock_weather.requests) == 1


def test_oversized_responses_are_rejected(mock_weather, settings):
    settings.EXTERNAL_API_MAX_RESPONSE_BYTES = 1000
    open_meteo_client = open_meteo.ProviderHttpClient(
        name="open-meteo-small",
        base_url=settings.OPEN_METEO_BASE_URL,
        max_response_bytes=1000,
        transport=httpx.MockTransport(mock_weather.handle),
    )
    with pytest.raises(InvalidUpstreamResponse):
        open_meteo_client.get_json(
            "/v1/forecast", params=open_meteo.build_params([CHICAGO], START, END)
        )
