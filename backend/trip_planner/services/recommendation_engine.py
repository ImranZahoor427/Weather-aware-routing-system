import math

from ..utils.units import meters_to_miles
from .route_analysis_service import (
    EXCLUSION_REASON_TEXT,
    INCOMPLETE_RISK_ANALYSIS,
    INCOMPLETE_WEATHER,
    INVALID_ROUTE_DATA,
    NO_TRAVEL,
)

RECOMMENDED = "recommended"
NO_ELIGIBLE_ROUTE = "no_eligible_route"

ALL_ROUTES_NO_TRAVEL = "ALL_ROUTES_NO_TRAVEL"
INSUFFICIENT_WEATHER_DATA = "INSUFFICIENT_WEATHER_DATA"
INCOMPLETE_RISK_ANALYSIS_CODE = "INCOMPLETE_RISK_ANALYSIS"
NO_VALID_ROUTES = "NO_VALID_ROUTES"
NO_ELIGIBLE_ROUTES = "NO_ELIGIBLE_ROUTES"

CRITERIA_ORDER = ("severe_miles", "high_miles", "average_risk", "duration")
ONLY_ELIGIBLE = "only_eligible"
TIE = "tie"


def _comparable(metrics):
    values = (metrics.severe_meters, metrics.high_meters, metrics.average_risk, metrics.duration_seconds)
    if any(isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value) for value in values):
        return None
    if any(value < 0 for value in values):
        return None
    severe, high, average, duration = values
    return (round(severe, 3), round(high, 3), round(average, 9), duration)


def recommend(routes):
    eligible, excluded = [], []
    for metrics in sorted(routes, key=lambda item: item.index):
        key = _comparable(metrics) if metrics.eligible else None
        if key is None:
            reasons = list(metrics.ineligibility_reasons) or [INCOMPLETE_RISK_ANALYSIS]
            excluded.append((metrics, reasons))
        else:
            eligible.append((key + (metrics.index,), metrics))
    eligible.sort(key=lambda item: item[0])
    ranked = [metrics for _key, metrics in eligible]
    excluded_routes = [
        {
            "route_id": metrics.route_id,
            "reasons": reasons,
            "explanation": f"{metrics.label} was excluded: {_reason_text(reasons)}.",
        }
        for metrics, reasons in excluded
    ]
    base = {
        "criteria_order": list(CRITERIA_ORDER),
        "eligible_route_count": len(ranked),
        "excluded_route_count": len(excluded),
        "ineligible_route_ids": [metrics.route_id for metrics, _reasons in excluded],
        "excluded_routes": excluded_routes,
    }
    if not ranked:
        reason = _no_recommendation_reason([reasons for _metrics, reasons in excluded])
        return base | {
            "status": NO_ELIGIBLE_ROUTE,
            "route_id": None,
            "ranking": [],
            "ranked_routes": [],
            "deciding_criterion": None,
            "tied_route_ids": [],
            "no_recommendation_reason": reason,
            "explanation": _no_recommendation_text(reason, excluded_routes),
        }

    keys = [key for key, _metrics in eligible]
    best = ranked[0]
    if len(ranked) == 1:
        criterion, tied = ONLY_ELIGIBLE, []
    else:
        criterion = next(
            (name for position, name in enumerate(CRITERIA_ORDER) if keys[0][position] != keys[1][position]),
            TIE,
        )
        tied = [metrics.route_id for key, metrics in eligible if key[:4] == keys[0][:4]] if criterion == TIE else []
    return base | {
        "status": RECOMMENDED,
        "route_id": best.route_id,
        "ranking": [metrics.route_id for metrics in ranked],
        "ranked_routes": [
            {
                "route_id": metrics.route_id,
                "rank": rank,
                "severe_miles": _miles(metrics.severe_meters),
                "high_miles": _miles(metrics.high_meters),
                "average_risk": round(metrics.average_risk, 4),
                "duration_seconds": metrics.duration_seconds,
            }
            for rank, metrics in enumerate(ranked, start=1)
        ],
        "deciding_criterion": criterion,
        "tied_route_ids": tied,
        "no_recommendation_reason": None,
        "explanation": _recommendation_text(criterion, ranked, tied, excluded_routes),
    }


def _no_recommendation_reason(reason_lists):
    if not reason_lists or all(INVALID_ROUTE_DATA in reasons for reasons in reason_lists):
        return NO_VALID_ROUTES
    if all(NO_TRAVEL in reasons for reasons in reason_lists):
        return ALL_ROUTES_NO_TRAVEL
    if any(NO_TRAVEL in reasons for reasons in reason_lists):
        return NO_ELIGIBLE_ROUTES
    if all(INCOMPLETE_WEATHER in reasons for reasons in reason_lists):
        return INSUFFICIENT_WEATHER_DATA
    if all(set(reasons) == {INCOMPLETE_RISK_ANALYSIS} for reasons in reason_lists):
        return INCOMPLETE_RISK_ANALYSIS_CODE
    return NO_ELIGIBLE_ROUTES


_NO_RECOMMENDATION_TEXT = {
    NO_VALID_ROUTES: "No route can be recommended: no route with valid route data is available.",
    ALL_ROUTES_NO_TRAVEL: "No route can be recommended: every route has No Travel conditions "
    "at one or more checkpoints.",
    INSUFFICIENT_WEATHER_DATA: "No route can be recommended: weather forecasts are missing for part of "
    "every route, so no route could be fully evaluated. This does not mean the weather is dangerous.",
    INCOMPLETE_RISK_ANALYSIS_CODE: "No route can be recommended: the risk analysis could not be completed "
    "for any route.",
    NO_ELIGIBLE_ROUTES: "No route can be recommended: no route meets the recommendation requirements.",
}


def _no_recommendation_text(reason, excluded_routes):
    return " ".join([_NO_RECOMMENDATION_TEXT[reason], *(item["explanation"] for item in excluded_routes)])


def _recommendation_text(criterion, ranked, tied, excluded_routes):
    best = ranked[0]
    if criterion == ONLY_ELIGIBLE:
        lead = (
            f"{best.label} is recommended because it is the only route that was fully evaluated without "
            "No Travel conditions. The other routes were excluded, not compared."
        )
    elif criterion == TIE:
        names = _join([metrics.label for metrics in ranked if metrics.route_id in tied])
        lead = (
            f"{names} are equal on all four ranking criteria (Severe miles, High miles, average risk and "
            f"travel time). {best.label} is shown as recommended because the routing provider listed it first."
        )
    else:
        runner = ranked[1]
        position = CRITERIA_ORDER.index(criterion)
        tied_on = ["Severe miles", "High miles", "average risk"][:position]
        prefix = f"The eligible routes are equal on {_join(tied_on)}, and " if tied_on else ""
        lead = f"{best.label} is recommended. {prefix}{_criterion_text(criterion, best, runner)}"
    excluded = " ".join(item["explanation"] for item in excluded_routes)
    return f"{lead} {excluded}".strip()


def _criterion_text(criterion, best, runner):
    if criterion == "severe_miles":
        return (
            f"It has the fewest Severe-risk miles ({_miles(best.severe_meters):.1f} mi, against "
            f"{_miles(runner.severe_meters):.1f} mi on {runner.label})."
        )
    if criterion == "high_miles":
        return (
            f"it has the fewest High-risk miles ({_miles(best.high_meters):.1f} mi, against "
            f"{_miles(runner.high_meters):.1f} mi on {runner.label})."
        )
    if criterion == "average_risk":
        return (
            f"it has the lowest average risk ({best.average_risk:.2f}, against {runner.average_risk:.2f} on "
            f"{runner.label}, on the 0-4 scale)."
        )
    return (
        f"it has the shortest travel time ({_duration(best.duration_seconds)}, against "
        f"{_duration(runner.duration_seconds)} on {runner.label})."
    )


def _reason_text(reasons):
    return _join([EXCLUSION_REASON_TEXT.get(reason, reason) for reason in reasons])


def _join(items):
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def _miles(meters):
    return round(meters_to_miles(meters), 3)


def _duration(seconds):
    minutes = round(seconds / 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours} h {minutes:02d} min" if hours else f"{minutes} min"
