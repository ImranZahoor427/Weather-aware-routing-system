from concurrent.futures import ThreadPoolExecutor

from rest_framework.test import APIClient

from .ors_fixtures import three_options

PLAN_URL = "/api/v1/trips/plan/"
CHECKPOINTS_URL = "/api/v1/trips/checkpoints/"
LOADS = (0, 30_000, 30_001, 40_000, 40_001, 45_000)


def post(url, payload):
    response = APIClient(HTTP_HOST="localhost").post(url, payload, format="json")
    return response.status_code, response.json()


def test_concurrent_plans_stay_independent(mock_ors, mock_weather, trip_payload):
    mock_ors.directions = three_options()
    loads = LOADS[:5]
    with ThreadPoolExecutor(max_workers=len(loads)) as pool:
        results = list(pool.map(lambda load: post(PLAN_URL, {**trip_payload, "load_weight_lbs": load}), loads))

    assert [status for status, _ in results] == [200] * len(loads)
    assert [body["risk_rules"]["load_weight_lbs"] for _, body in results] == list(loads)
    assert len({body["route_set"]["id"] for _, body in results}) == len(loads)
    status, body = post(PLAN_URL, trip_payload)
    assert status == 429
    assert body["error"]["code"] == "RATE_LIMITED"


def test_concurrent_recalculations_of_one_route_set_keep_their_own_load(client, mock_ors, mock_weather, trip_payload):
    mock_ors.directions = three_options()
    planned = client.post(PLAN_URL, trip_payload, format="json").json()
    route_set_id = planned["route_set"]["id"]

    def recalculate(load):
        return post(CHECKPOINTS_URL, {"route_set_id": route_set_id, "sampling_interval_miles": 10, "load_weight_lbs": load})

    with ThreadPoolExecutor(max_workers=len(LOADS)) as pool:
        results = list(pool.map(recalculate, LOADS))

    assert [status for status, _ in results] == [200] * len(LOADS)
    assert [body["load_weight_lbs"] for _, body in results] == list(LOADS)
    assert all(len(body["routes"]) == 3 for _, body in results)
