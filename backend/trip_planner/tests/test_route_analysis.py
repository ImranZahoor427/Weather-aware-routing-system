from types import SimpleNamespace

import pytest

from trip_planner.services.route_analysis_service import analyze_route, route_status_for_trip, segment_level
from trip_planner.utils.units import METERS_PER_MILE

MILE = METERS_PER_MILE


def risk(level):
    if level is None:
        return {"status": "incomplete", "level": "UNAVAILABLE", "missing_fields": ["wind_speed_mph"]}
    if level == "NT_PARTIAL":
        return {"status": "incomplete", "level": "NO_TRAVEL", "missing_fields": ["snowfall_rate_in_per_hour"]}
    return {"status": "complete", "level": level, "missing_fields": []}


def build_route(levels, miles, *, route_id="route-1", weather_status=None, edges=None):
    assert len(levels) == len(miles)
    checkpoints = [
        {
            "id": f"{route_id}-cp-{i}",
            "distance_from_start_meters": round(mile * MILE, 3),
            "latitude": 40.0,
            "longitude": -90.0 + mile / 100,
            "geometry_edge_index": edges[i] if edges else 0,
            "risk": risk(level),
        }
        for i, (level, mile) in enumerate(zip(levels, miles, strict=True))
    ]
    intervals = [
        {
            "from_checkpoint_id": a["id"],
            "to_checkpoint_id": b["id"],
            "distance_meters": round(b["distance_from_start_meters"] - a["distance_from_start_meters"], 3),
        }
        for a, b in zip(checkpoints, checkpoints[1:])
    ]
    complete = all(level not in (None, "NT_PARTIAL") for level in levels)
    return {
        "id": route_id,
        "checkpoint_analysis_status": "complete",
        "weather_analysis_status": weather_status or ("complete" if complete else "partial"),
        "checkpoints": checkpoints,
        "checkpoint_intervals": intervals,
    }


def analyze(route, total_miles, duration=3600.0, profile=None):
    return analyze_route(
        route,
        profile,
        distance_meters=round(total_miles * MILE, 3),
        duration_seconds=duration,
        index=0,
        label="Route 1",
    )


@pytest.mark.parametrize(
    ("start", "end", "expected"),
    [
        ("LOW", "LOW", "LOW"),
        ("LOW", "MODERATE", "MODERATE"),
        ("LOW", "HIGH", "HIGH"),
        ("HIGH", "SEVERE", "SEVERE"),
        ("SEVERE", "NO_TRAVEL", "NO_TRAVEL"),
        ("NO_TRAVEL", "UNAVAILABLE", "NO_TRAVEL"),
        ("UNAVAILABLE", "NO_TRAVEL", "NO_TRAVEL"),
        ("LOW", "UNAVAILABLE", "UNAVAILABLE"),
        ("UNAVAILABLE", "SEVERE", "UNAVAILABLE"),
        (None, "LOW", "UNAVAILABLE"),
    ],
)
def test_segment_takes_the_higher_endpoint(start, end, expected):
    assert segment_level(start, end) == expected


def test_brief_example_87_miles_at_25():
    route = build_route(["LOW", "LOW", "HIGH", "SEVERE", "MODERATE"], [0, 25, 50, 75, 87])
    segments, summary, metrics = analyze(route, 87)
    assert [s["level"] for s in segments] == ["LOW", "HIGH", "SEVERE", "SEVERE"]
    assert [s["distance_miles"] for s in segments] == [25.0, 25.0, 25.0, 12.0]
    assert summary["risk_miles"] == {"LOW": 25.0, "MODERATE": 0.0, "HIGH": 25.0, "SEVERE": 37.0, "NO_TRAVEL": 0.0}
    assert summary["average_risk"] == pytest.approx((0 * 25 + 2 * 25 + 3 * 37) / 87, abs=1e-4)
    assert summary["status"] == "complete" and summary["eligible"] is True
    assert metrics.severe_meters == pytest.approx(37 * MILE, abs=0.01)


def test_average_is_weighted_by_actual_segment_distance():
    route = build_route(["LOW", "LOW", "HIGH", "HIGH", "MODERATE"], [0, 25, 50, 75, 87])
    segments, summary, metrics = analyze(route, 87)
    assert [s["level"] for s in segments] == ["LOW", "HIGH", "HIGH", "HIGH"]
    assert summary["average_risk"] == round((0 * 25 + 2 * 62) / 87, 4)
    assert metrics.average_risk == pytest.approx(124 / 87, rel=1e-12)
    assert summary["average_risk"] != 1.0


@pytest.mark.parametrize("level", ["LOW", "MODERATE", "HIGH", "SEVERE"])
def test_entire_route_one_level(level):
    route = build_route([level] * 5, [0, 25, 50, 75, 100])
    _segments, summary, _ = analyze(route, 100)
    assert summary["risk_miles"][level] == 100.0
    assert sum(summary["risk_miles"].values()) == 100.0
    assert summary["average_risk"] == {"LOW": 0, "MODERATE": 1, "HIGH": 2, "SEVERE": 3}[level]
    assert summary["eligible"] is True


def test_high_and_severe_miles_are_separate():
    route = build_route(["HIGH", "HIGH", "SEVERE"], [0, 10, 30])
    _segments, summary, _ = analyze(route, 30)
    assert summary["risk_miles"]["HIGH"] == 10.0
    assert summary["risk_miles"]["SEVERE"] == 20.0


def test_route_with_no_travel_is_ineligible_but_kept():
    route = build_route(["LOW", "NO_TRAVEL", "LOW"], [0, 25, 40])
    segments, summary, metrics = analyze(route, 40)
    assert [s["level"] for s in segments] == ["NO_TRAVEL", "NO_TRAVEL"]
    assert summary["risk_miles"]["NO_TRAVEL"] == 40.0
    assert summary["risk_miles"]["SEVERE"] == 0.0
    assert summary["has_no_travel_conditions"] is True
    assert summary["no_travel_checkpoint_count"] == 1
    assert summary["no_travel_segment_count"] == 2
    assert summary["eligible"] is False and summary["ineligibility_reasons"] == ["no_travel"]
    assert summary["status"] == "complete"
    assert summary["average_risk"] == 4.0
    assert metrics.eligible is False


def test_incomplete_coverage():
    route = build_route(["LOW", None, "LOW", "MODERATE"], [0, 25, 50, 60])
    segments, summary, metrics = analyze(route, 60)
    assert [s["level"] for s in segments] == ["UNAVAILABLE", "UNAVAILABLE", "MODERATE"]
    assert [s["score"] for s in segments] == [None, None, 1]
    assert segments[0]["analysis_complete"] is False
    assert summary["unassessed_miles"] == 50.0
    assert summary["assessed_miles"] == 10.0
    assert summary["risk_coverage_percent"] == pytest.approx(16.7)
    assert summary["average_risk"] is None
    assert summary["evaluated_average_risk"] == 1.0
    assert summary["status"] == "partial"
    assert summary["eligible"] is False and summary["ineligibility_reasons"] == ["incomplete_weather"]
    assert summary["unknown_checkpoint_count"] == 1
    assert summary["max_risk"] == "MODERATE"
    assert metrics.average_risk is None and metrics.severe_meters is None


def test_partial_weather_with_confirmed_no_travel():
    route = build_route(["LOW", "NT_PARTIAL", "LOW"], [0, 25, 50])
    segments, summary, _ = analyze(route, 50)
    assert {s["level"] for s in segments} == {"NO_TRAVEL"}
    assert summary["status"] == "partial"
    assert summary["ineligibility_reasons"] == ["no_travel", "incomplete_weather"]
    assert summary["has_no_travel_conditions"] is True


def test_zero_evaluated_distance():
    route = build_route([None, None, None], [0, 25, 30])
    _segments, summary, _ = analyze(route, 30)
    assert summary["status"] == "unavailable"
    assert summary["assessed_miles"] == 0.0 and summary["unassessed_miles"] == 30.0
    assert summary["average_risk"] is None and summary["evaluated_average_risk"] is None
    assert summary["max_risk"] is None and summary["max_risk_score"] is None


def test_short_final_segment_and_unequal_lengths():
    route = build_route(["LOW", "MODERATE", "LOW", "HIGH"], [0, 50, 100, 103.4])
    segments, summary, _ = analyze(route, 103.4)
    assert [s["distance_miles"] for s in segments] == [50.0, 50.0, 3.4]
    assert summary["average_risk"] == pytest.approx((1 * 50 + 1 * 50 + 2 * 3.4) / 103.4, abs=1e-4)


def test_route_shorter_than_the_interval():
    route = build_route(["LOW", "SEVERE"], [0, 7.2])
    segments, summary, _ = analyze(route, 7.2)
    assert len(segments) == 1
    assert summary["risk_miles"]["SEVERE"] == 7.2


def test_each_segment_is_counted_once_and_categories_reconcile():
    levels = ["LOW", "MODERATE", "HIGH", "SEVERE", None, "LOW", "NO_TRAVEL", "LOW"]
    miles = [0, 10, 20, 30, 40, 50, 60, 64.321]
    route = build_route(levels, miles)
    segments, summary, _ = analyze(route, 64.321)
    assert len(segments) == len(levels) - 1
    assert len({s["id"] for s in segments}) == len(segments)
    total = sum(summary["risk_miles"].values()) + summary["unassessed_miles"]
    assert total == pytest.approx(summary["total_distance_miles"], abs=0.01)
    assert summary["segment_count"] == 7


def test_average_risk_stays_on_the_0_to_4_scale():
    for levels in (["LOW"] * 3, ["NO_TRAVEL"] * 3, ["LOW", "NO_TRAVEL", "LOW"]):
        _segments, summary, _ = analyze(build_route(levels, [0, 5, 9]), 9)
        assert 0 <= summary["average_risk"] <= 4


def test_duplicate_checkpoint_ids_invalidate_the_segments():
    route = build_route(["LOW", "LOW", "LOW"], [0, 10, 20])
    route["checkpoints"][2]["id"] = route["checkpoints"][1]["id"]
    segments, summary, _ = analyze(route, 20)
    assert segments == []
    assert summary["status"] == "unavailable"
    assert summary["unassessed_miles"] == 20.0
    assert "incomplete_risk_analysis" in summary["ineligibility_reasons"]


@pytest.mark.parametrize("bad", [-5.0, float("nan"), float("inf"), "10", None, True])
def test_invalid_segment_distances(bad):
    route = build_route(["LOW", "LOW", "LOW"], [0, 10, 20])
    route["checkpoint_intervals"][0]["distance_meters"] = bad
    segments, summary, _ = analyze(route, 20)
    assert segments == [] and summary["eligible"] is False


def test_missing_endpoint_reference():
    route = build_route(["LOW", "LOW", "LOW"], [0, 10, 20])
    route["checkpoint_intervals"][1]["to_checkpoint_id"] = "route-1-cp-99"
    segments, summary, _ = analyze(route, 20)
    assert segments == [] and summary["ineligibility_reasons"] == ["incomplete_risk_analysis"]


def test_intervals_that_do_not_cover_the_route_are_rejected():
    route = build_route(["LOW", "LOW", "LOW"], [0, 10, 20])
    segments, summary, _ = analyze(route, 25)
    assert segments == [] and summary["status"] == "unavailable"


def test_rounding_within_tolerance_still_reconciles():
    route = build_route(["LOW", "LOW", "LOW"], [0, 10, 20])
    _segments, summary, _ = analyze_route(
        route, None, distance_meters=20 * MILE + 0.4, duration_seconds=60.0, index=0, label="Route 1"
    )
    assert summary["status"] == "complete" and summary["eligible"] is True


@pytest.mark.parametrize(("distance", "duration"), [(0.0, 60.0), (-1.0, 60.0), (20 * MILE, 0.0), (20 * MILE, None)])
def test_invalid_route_distance_or_duration(distance, duration):
    route = build_route(["LOW", "LOW", "LOW"], [0, 10, 20])
    _segments, summary, metrics = analyze_route(
        route, None, distance_meters=distance, duration_seconds=duration, index=0, label="Route 1"
    )
    assert summary["eligible"] is False
    assert "invalid_route_data" in summary["ineligibility_reasons"]
    assert metrics.eligible is False and metrics.duration_seconds is None


def test_failed_checkpoint_analysis_is_unavailable():
    route = {"id": "route-2", "checkpoint_analysis_status": "failed", "checkpoints": [], "checkpoint_intervals": []}
    segments, summary, _ = analyze(route, 50)
    assert segments == []
    assert summary["status"] == "unavailable"
    assert summary["ineligibility_reasons"] == ["incomplete_risk_analysis"]
    assert summary["unassessed_miles"] == 50.0
    assert summary["risk_miles"] == {"LOW": 0.0, "MODERATE": 0.0, "HIGH": 0.0, "SEVERE": 0.0, "NO_TRAVEL": 0.0}


def test_segment_geometry_follows_the_route_line():
    coordinates = ((40.0, -90.0), (40.5, -89.5), (40.0, -89.0), (40.0, -88.0))
    profile = SimpleNamespace(coordinates=coordinates)
    route = build_route(["LOW", "LOW", "LOW"], [0, 10, 20], edges=[0, 2, 2])
    route["checkpoints"][0].update(latitude=40.0, longitude=-90.0)
    route["checkpoints"][1].update(latitude=40.0, longitude=-89.0)
    route["checkpoints"][2].update(latitude=40.0, longitude=-88.0)
    segments, _summary, _ = analyze(route, 20, profile=profile)
    first, second = (segment["geometry"] for segment in segments)
    assert first == {"type": "LineString", "coordinates": [[-90.0, 40.0], [-89.5, 40.5], [-89.0, 40.0]]}
    assert second == {"type": "LineString", "coordinates": [[-89.0, 40.0], [-88.0, 40.0]]}


def test_segment_geometry_is_omitted_rather_than_invented():
    route = build_route(["LOW", "LOW"], [0, 10], edges=[0, 7])
    segments, _summary, _ = analyze(route, 10, profile=SimpleNamespace(coordinates=((40.0, -90.0), (40.0, -89.0))))
    assert segments[0]["geometry"] is None
    segments, _summary, _ = analyze(route, 10, profile=None)
    assert segments[0]["geometry"] is None


def test_trip_status():
    assert route_status_for_trip(["complete", "complete"]) == "complete"
    assert route_status_for_trip(["complete", "partial"]) == "partial"
    assert route_status_for_trip(["complete", "unavailable"]) == "partial"
    assert route_status_for_trip(["unavailable"]) == "unavailable"
    assert route_status_for_trip([]) == "unavailable"


@pytest.mark.parametrize(
    ("levels", "max_risk", "eligible", "severe", "high", "average"),
    [
        (["LOW"] * 5, "LOW", True, 0.0, 0.0, 0.0),
        (["MODERATE"] * 5, "MODERATE", True, 0.0, 0.0, 1.0),
        (["LOW", "LOW", "HIGH", "LOW", "LOW"], "HIGH", True, 0.0, 50.0, 1.0),
        (["MODERATE", "SEVERE", "MODERATE", "MODERATE", "MODERATE"], "SEVERE", True, 50.0, 0.0, 2.0),
    ],
)
def test_route_aggregation_scenarios(levels, max_risk, eligible, severe, high, average):
    _segments, summary, metrics = analyze(build_route(levels, [0, 25, 50, 75, 100]), 100)

    assert summary["max_risk"] == max_risk
    assert summary["eligible"] is eligible
    assert summary["risk_miles"]["SEVERE"] == pytest.approx(severe)
    assert summary["risk_miles"]["HIGH"] == pytest.approx(high)
    assert summary["average_risk"] == pytest.approx(average)
    assert metrics.severe_meters == pytest.approx(severe * MILE, abs=0.01)


def test_one_no_travel_checkpoint_among_low_ones_stays_visible_despite_a_low_average():
    levels = ["LOW"] * 20 + ["NO_TRAVEL"]
    miles = [index * 10 for index in range(21)]
    segments, summary, metrics = analyze(build_route(levels, miles), 200)

    assert summary["max_risk"] == "NO_TRAVEL"
    assert summary["has_no_travel_conditions"] is True
    assert summary["no_travel_checkpoint_count"] == 1
    assert summary["average_risk"] == pytest.approx(0.2)
    assert summary["eligible"] is False and metrics.eligible is False
    assert summary["ineligibility_reasons"][0] == "no_travel"
    assert [segment["level"] for segment in segments][-1] == "NO_TRAVEL"


def test_several_no_travel_checkpoints_are_each_counted():
    _segments, summary, _metrics = analyze(
        build_route(["NO_TRAVEL", "LOW", "NO_TRAVEL", "LOW", "NO_TRAVEL"], [0, 25, 50, 75, 100]), 100
    )

    assert summary["no_travel_checkpoint_count"] == 3
    assert summary["no_travel_segment_count"] == 4
    assert summary["risk_miles"]["NO_TRAVEL"] == pytest.approx(100.0)
