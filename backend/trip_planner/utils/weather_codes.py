WMO_CODES = {
    0: ("clear", "Clear sky"),
    1: ("mostly_clear", "Mainly clear"),
    2: ("partly_cloudy", "Partly cloudy"),
    3: ("overcast", "Overcast"),
    45: ("fog", "Fog"),
    48: ("fog", "Depositing rime fog"),
    51: ("drizzle", "Light drizzle"),
    53: ("drizzle", "Moderate drizzle"),
    55: ("drizzle", "Dense drizzle"),
    56: ("freezing_rain", "Light freezing drizzle"),
    57: ("freezing_rain", "Dense freezing drizzle"),
    61: ("rain", "Slight rain"),
    63: ("rain", "Moderate rain"),
    65: ("rain", "Heavy rain"),
    66: ("freezing_rain", "Light freezing rain"),
    67: ("freezing_rain", "Heavy freezing rain"),
    71: ("snow", "Slight snowfall"),
    73: ("snow", "Moderate snowfall"),
    75: ("snow", "Heavy snowfall"),
    77: ("snow", "Snow grains"),
    80: ("rain", "Slight rain showers"),
    81: ("rain", "Moderate rain showers"),
    82: ("rain", "Violent rain showers"),
    85: ("snow", "Slight snow showers"),
    86: ("snow", "Heavy snow showers"),
    95: ("thunderstorm", "Thunderstorm"),
    96: ("thunderstorm", "Thunderstorm with slight hail"),
    99: ("thunderstorm", "Thunderstorm with heavy hail"),
}


def describe_weather_code(code):
    known = WMO_CODES.get(code) if isinstance(code, int) and not isinstance(code, bool) else None
    if known is None:
        return None
    condition, description = known
    return {"code": code, "condition": condition, "description": description}
