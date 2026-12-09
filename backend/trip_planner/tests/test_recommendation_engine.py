import itertools
import math

import pytest

from trip_planner.services.recommendation_engine import recommend
from trip_planner.services.route_analysis_service import RouteRiskMetrics
from trip_planner.utils.units import METERS_PER_MILE


def route(number, severe=0.0, high=0.0, average=0.0, minutes=300.0, *, reasons=(), index=None):
    eligible = not reasons
    return RouteRiskMetrics(
        route_id=f"route-{number}",
        index=number - 1 if index is None else index,
        label=f"Route {number}",
        eligible=eligible,
        ineligibility_reasons=tuple(reasons),
        severe_meters=severe * METERS_PER_MILE if eligible else None,
        high_meters=high * METERS_PER_MILE if eligible else None,
        average_risk=average if eligible else None,
        duration_seconds=minutes * 60,
    )


def test_brief_example_fewest_severe_miles_wins_over_travel_time():
    result = recommend(
        [
            route(1, severe=10, high=20, average=0.85, minutes=320),
            route(2, severe=0, high=35, average=0.90, minutes=340),
            route(3, severe=25, high=15, average=1.20, minutes=290),
        ]
    )
    assert result["status"] == "recommended"
    assert result["route_id"] == "route-2"
    assert result["ranking"] == ["route-2", "route-1", "route-3"]
    assert result["deciding_criterion"] == "severe_miles"
    assert result["eligible_route_count"] == 3 and result["excluded_route_count"] == 0
    assert result["explanation"].startswith("Route 2 is recommended. It has the fewest Severe-risk miles")


def test_brief_example_high_miles_break_severe_ties():
    result = recommend([route(1, high=15, average=1.0, minutes=300), route(2, high=10, average=1.2, minutes=350)])
    assert result["route_id"] == "route-2"
    assert result["deciding_criterion"] == "high_miles"
    assert "equal on Severe miles" in result["explanation"]


def test_brief_example_average_risk_breaks_remaining_ties():
    result = recommend([route(1, high=10, average=0.75, minutes=330), route(2, high=10, average=0.95, minutes=300)])
    assert result["route_id"] == "route-1"
    assert result["deciding_criterion"] == "average_risk"


def test_brief_example_travel_time_decides_last():
    result = recommend([route(1, high=10, average=0.75, minutes=330), route(2, high=10, average=0.75, minutes=300)])
    assert result["route_id"] == "route-2"
    assert result["deciding_criterion"] == "duration"
    assert "shortest travel time (5 h 00 min, against 5 h 30 min on Route 1)" in result["explanation"]


def test_exact_tie_uses_provider_order_and_says_so():
    result = recommend([route(2, high=3, minutes=300), route(1, high=3, minutes=300)])
    assert result["route_id"] == "route-1"
    assert result["deciding_criterion"] == "tie"
    assert result["tied_route_ids"] == ["route-1", "route-2"]
    assert "listed it first" in result["explanation"]


def test_floating_point_noise_does_not_decide():
    a = route(1, severe=10, average=0.5, minutes=310)
    b = route(2, severe=10, average=0.5, minutes=300)
    b = RouteRiskMetrics(**{**b.__dict__, "severe_meters": a.severe_meters + 1e-7, "average_risk": 0.5 + 1e-13})
    assert recommend([a, b])["deciding_criterion"] == "duration"


def test_shorter_route_cannot_override_fewer_severe_miles():
    result = recommend([route(1, severe=0.001, minutes=60), route(2, severe=0, high=500, average=3.9, minutes=900)])
    assert result["route_id"] == "route-2"


def test_result_does_not_depend_on_input_order():
    routes = [route(1, severe=5, minutes=300), route(2, severe=2, minutes=400), route(3, severe=2, high=1, minutes=200)]
    results = {recommend(list(order))["route_id"] for order in itertools.permutations(routes)}
    assert results == {"route-2"}


def test_no_travel_routes_are_excluded_and_never_recommended():
    result = recommend(
        [route(1, reasons=["no_travel"]), route(2, severe=50, high=50, average=2.5), route(3, reasons=["no_travel"])]
    )
    assert result["route_id"] == "route-2"
    assert result["deciding_criterion"] == "only_eligible"
    assert result["ineligible_route_ids"] == ["route-1", "route-3"]
    assert result["excluded_routes"][0] == {
        "route_id": "route-1",
        "reasons": ["no_travel"],
        "explanation": "Route 1 was excluded: No Travel conditions.",
    }
    assert "only route that was fully evaluated" in result["explanation"]
    assert "not compared" in result["explanation"]


@pytest.mark.parametrize("reason", ["incomplete_weather", "incomplete_risk_analysis"])
def test_incomplete_routes_are_excluded(reason):
    result = recommend([route(1, reasons=[reason]), route(2, severe=1), route(3, severe=2)])
    assert result["ranking"] == ["route-2", "route-3"]
    assert result["excluded_route_count"] == 1


def test_three_eligible_routes_are_all_ranked():
    result = recommend([route(1, severe=2), route(2, severe=1), route(3, severe=3)])
    assert [item["route_id"] for item in result["ranked_routes"]] == ["route-2", "route-1", "route-3"]
    assert result["ranked_routes"][0] == {
        "route_id": "route-2",
        "rank": 1,
        "severe_miles": 1.0,
        "high_miles": 0.0,
        "average_risk": 0.0,
        "duration_seconds": 18000.0,
    }


@pytest.mark.parametrize(
    ("reasons", "code"),
    [
        ([["no_travel"], ["no_travel", "incomplete_weather"]], "ALL_ROUTES_NO_TRAVEL"),
        ([["incomplete_weather"], ["incomplete_weather"]], "INSUFFICIENT_WEATHER_DATA"),
        ([["incomplete_risk_analysis"], ["incomplete_risk_analysis"]], "INCOMPLETE_RISK_ANALYSIS"),
        ([["no_travel"], ["incomplete_weather"]], "NO_ELIGIBLE_ROUTES"),
        ([["incomplete_weather"], ["incomplete_risk_analysis"]], "NO_ELIGIBLE_ROUTES"),
        ([["invalid_route_data"]], "NO_VALID_ROUTES"),
    ],
)
def test_no_eligible_route_reasons(reasons, code):
    result = recommend([route(number, reasons=r) for number, r in enumerate(reasons, start=1)])
    assert result["status"] == "no_eligible_route"
    assert result["route_id"] is None
    assert result["ranking"] == [] and result["eligible_route_count"] == 0
    assert result["no_recommendation_reason"] == code
    assert result["excluded_route_count"] == len(reasons)
    assert result["explanation"].startswith("No route can be recommended")


def test_missing_weather_is_not_described_as_dangerous():
    result = recommend([route(1, reasons=["incomplete_weather"])])
    assert "does not mean the weather is dangerous" in result["explanation"]
    assert "No Travel" not in result["explanation"]


def test_no_routes_at_all():
    result = recommend([])
    assert result["no_recommendation_reason"] == "NO_VALID_ROUTES"
    assert result["route_id"] is None


@pytest.mark.parametrize("bad", [math.nan, math.inf, -1.0, None])
def test_invalid_ranking_metrics_exclude_the_route(bad):
    broken = RouteRiskMetrics(**{**route(1).__dict__, "average_risk": bad})
    result = recommend([broken, route(2, severe=9)])
    assert result["route_id"] == "route-2"
    assert result["excluded_routes"][0]["route_id"] == "route-1"


def test_exactly_one_route_is_recommended_and_it_is_eligible():
    routes = [route(1, reasons=["no_travel"]), route(2, severe=1), route(3, severe=1, minutes=100)]
    result = recommend(routes)
    assert result["route_id"] == "route-3"
    assert result["route_id"] not in result["ineligible_route_ids"]
    assert result["criteria_order"] == ["severe_miles", "high_miles", "average_risk", "duration"]
    assert "limitations" not in result
