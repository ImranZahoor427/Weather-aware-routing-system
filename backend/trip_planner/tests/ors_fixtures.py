import json

import httpx

CHICAGO = (41.8781, -87.6298)
DETROIT = (42.3314, -83.0458)
JOLIET = (41.5250, -88.0817)


def line(start, end, steps=10, bend=0.0):
    points = []
    for i in range(steps + 1):
        t = i / steps
        lat = start[0] + (end[0] - start[0]) * t + bend * 4 * t * (1 - t)
        lon = start[1] + (end[1] - start[1]) * t
        points.append((round(lat, 6), round(lon, 6)))
    return points


def feature(points, *, distance, duration, steps=True, warnings=None):
    last = len(points) - 1
    segment = {"distance": distance, "duration": duration}
    if steps:
        half = last // 2
        segment["steps"] = [
            {"distance": distance / 2, "duration": duration / 2, "type": 11, "instruction": "Head east",
             "name": "-", "way_points": [0, half]},
            {"distance": distance / 2, "duration": duration / 2, "type": 0, "instruction": "Continue",
             "name": "-", "way_points": [half, last]},
            {"distance": 0.0, "duration": 0.0, "type": 10, "instruction": "Arrive", "name": "-",
             "way_points": [last, last]},
        ]
    properties = {"segments": [segment], "summary": {"distance": distance, "duration": duration},
                  "way_points": [0, last]}
    if warnings:
        properties["warnings"] = warnings
    return {
        "bbox": [min(p[1] for p in points), min(p[0] for p in points), max(p[1] for p in points),
                 max(p[0] for p in points)],
        "type": "Feature",
        "properties": properties,
        "geometry": {"coordinates": [[lon, lat] for lat, lon in points], "type": "LineString"},
    }


def directions_response(*features):
    return {
        "type": "FeatureCollection",
        "bbox": [-88.0, 41.0, -83.0, 43.0],
        "features": list(features),
        "metadata": {"attribution": "openrouteservice.org | OpenStreetMap contributors", "service": "routing",
                     "engine": {"version": "test-fixture"}},
    }


def recommended_feature():
    return feature(line(CHICAGO, DETROIT), distance=386_000.0, duration=16_200.0)


def shortest_feature():
    return feature(line(CHICAGO, DETROIT, bend=0.3), distance=391_000.0, duration=18_900.0)


def avoid_highways_feature():
    return feature(line(CHICAGO, DETROIT, bend=-0.3), distance=394_000.0, duration=25_400.0)


def error_body(code, message):
    return {"error": {"code": code, "message": message}, "info": {"engine": {"version": "test-fixture"}}}


def request_option(request):
    body = json.loads(request.content)
    if "alternative_routes" in body:
        return "alternatives"
    if body.get("options", {}).get("avoid_features") == ["highways"]:
        return "avoid_highways"
    return body.get("preference")


def by_option(**handlers):
    def handle(request):
        outcome = handlers[request_option(request)]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome(request)

    return handle


def json_response(payload, status=200):
    return lambda request: httpx.Response(status, json=payload)


def three_options(**overrides):
    handlers = {
        "recommended": json_response(directions_response(recommended_feature())),
        "shortest": json_response(directions_response(shortest_feature())),
        "avoid_highways": json_response(directions_response(avoid_highways_feature())),
    }
    handlers.update(overrides)
    return by_option(**handlers)


def geocode_feature(label, lat, lon, *, gid="whosonfirst:locality:85940195", layer="locality", locality=None,
                    region=None, region_a=None, country="United States", country_a="USA", postalcode=None,
                    name=None):
    properties = {
        "id": gid.rsplit(":", 1)[-1],
        "gid": gid,
        "layer": layer,
        "source": "whosonfirst",
        "name": name or label.split(",")[0],
        "country": country,
        "country_a": country_a,
        "region": region,
        "region_a": region_a,
        "locality": locality,
        "postalcode": postalcode,
        "label": label,
    }
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": {key: value for key, value in properties.items() if value is not None},
    }


def geocode_response(*features):
    return {"geocoding": {"version": "0.2", "attribution": "test-fixture"}, "type": "FeatureCollection",
            "features": list(features)}
