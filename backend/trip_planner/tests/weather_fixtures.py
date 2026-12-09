from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs

import httpx

HOUR = timedelta(hours=1)
UNITS = {
    "time": "iso8601",
    "wind_speed_10m": "mp/h",
    "rain": "mm",
    "showers": "mm",
    "snowfall": "cm",
    "weather_code": "wmo code",
}


def calm(latitude, longitude, hour):
    return {
        "wind_speed_10m": 10.0 + hour.hour % 6,
        "rain": 0.0,
        "showers": 0.0,
        "snowfall": 0.0,
        "weather_code": 3,
    }


def parse_hour(text):
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


def hours_between(start, end):
    hours, current = [], start
    while current <= end:
        hours.append(current)
        current += HOUR
    return hours


def location_item(position, latitude, longitude, hours, weather=calm, *, units=UNITS, grid_offset=0.01):
    item = {
        "latitude": round(latitude + grid_offset, 6),
        "longitude": round(longitude + grid_offset, 6),
        "generationtime_ms": 0.5,
        "utc_offset_seconds": 0,
        "timezone": "GMT",
        "timezone_abbreviation": "GMT",
        "elevation": 180.0,
        "hourly_units": dict(units),
        "hourly": {"time": [hour.strftime("%Y-%m-%dT%H:%M") for hour in hours]},
    }
    if position:
        item["location_id"] = position
    rows = [weather(latitude, longitude, hour) for hour in hours]
    for variable in ("wind_speed_10m", "rain", "showers", "snowfall", "weather_code"):
        item["hourly"][variable] = [row.get(variable) for row in rows]
    return item


def forecast_payload(latitudes, longitudes, start, end, weather=calm, **kwargs):
    hours = hours_between(start, end)
    items = [
        location_item(position, latitude, longitude, hours, weather, **kwargs)
        for position, (latitude, longitude) in enumerate(zip(latitudes, longitudes, strict=True))
    ]
    return items[0] if len(items) == 1 else items


def request_locations(request):
    query = parse_qs(request.url.query.decode())
    latitudes = [float(value) for value in query["latitude"][0].split(",")]
    longitudes = [float(value) for value in query["longitude"][0].split(",")]
    return latitudes, longitudes, query


class MockOpenMeteo:
    def __init__(self):
        self.requests = []
        self.weather = calm
        self.handler = None
        self.last_available_hour = None

    @property
    def location_count(self):
        return sum(len(request_locations(request)[0]) for request in self.requests)

    def handle(self, request):
        self.requests.append(request)
        if isinstance(self.handler, Exception):
            raise self.handler
        if self.handler is not None:
            return self.handler(request)
        return httpx.Response(200, json=self.payload_for(request))

    def payload_for(self, request):
        latitudes, longitudes, query = request_locations(request)
        start = parse_hour(query["start_hour"][0])
        end = parse_hour(query["end_hour"][0])
        if self.last_available_hour is not None:
            end = min(end, self.last_available_hour)
        return forecast_payload(latitudes, longitudes, start, end, self.weather)
