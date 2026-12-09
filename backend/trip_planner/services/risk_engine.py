import math
from decimal import ROUND_DOWN, Decimal

from ..constants import (
    LOAD_WIND_RULES,
    RAIN_RISK_BANDS_IN_PER_HOUR,
    RISK_LABELS,
    RISK_LEVELS,
    RISK_LOW,
    RISK_NO_TRAVEL,
    RISK_SCORES,
    RISK_UNAVAILABLE,
    SNOW_RISK_BANDS_IN_PER_HOUR,
    WIND_RISK_BANDS_MPH,
)

WIND_FIELD = "wind_speed_mph"
RAIN_FIELD = "rain_rate_in_per_hour"
SNOW_FIELD = "snowfall_rate_in_per_hour"

COMPLETE = "complete"
INCOMPLETE = "incomplete"


class InvalidRiskInput(ValueError):
    pass
_COMPONENTS = (
    ("wind", WIND_FIELD, WIND_RISK_BANDS_MPH, "WIND", "Wind speed", "mph", 1),
    ("rain", RAIN_FIELD, RAIN_RISK_BANDS_IN_PER_HOUR, "RAIN", "Rainfall", "in/hr", 2),
    ("snow", SNOW_FIELD, SNOW_RISK_BANDS_IN_PER_HOUR, "SNOW", "Snowfall", "in/hr", 2),
)


def is_valid_measurement(value):
    return (
        not isinstance(value, bool)
        and isinstance(value, int | float)
        and math.isfinite(value)
        and value >= 0
    )


def classify(value, bands):
    if not is_valid_measurement(value):
        raise InvalidRiskInput("Weather measurements must be finite, non-negative numbers.")
    for level, bound, included in bands:
        if value > bound or (included and value == bound):
            return level
    return RISK_LOW


def classify_wind(mph):
    return classify(mph, WIND_RISK_BANDS_MPH)


def classify_rain(in_per_hour):
    return classify(in_per_hour, RAIN_RISK_BANDS_IN_PER_HOUR)


def classify_snow(in_per_hour):
    return classify(in_per_hour, SNOW_RISK_BANDS_IN_PER_HOUR)


def validate_load_weight(load_weight_lbs):
    if not is_valid_measurement(load_weight_lbs):
        raise InvalidRiskInput("Load weight must be a finite, non-negative number of pounds.")
    return load_weight_lbs


def apply_load_rules(wind_level, load_weight_lbs):
    validate_load_weight(load_weight_lbs)
    for rule in LOAD_WIND_RULES:
        _number, band, load_above, adjusted, _code = rule
        if wind_level == band and load_weight_lbs > load_above:
            if RISK_SCORES[adjusted] > RISK_SCORES[wind_level]:
                return adjusted, rule
    return wind_level, None


def max_level(levels):
    known = [level for level in levels if level in RISK_SCORES]
    return max(known, key=RISK_SCORES.__getitem__) if known else None


def score_of(level):
    return RISK_SCORES.get(level)


def _assess(weather, load_weight_lbs):
    validate_load_weight(load_weight_lbs)
    weather = weather if isinstance(weather, dict) else {}
    levels, values, problems = {}, {}, []
    for component, field, bands, prefix, name, _unit, _decimals in _COMPONENTS:
        value = weather.get(field)
        if value is None:
            problems.append((field, f"MISSING_{prefix}_DATA", f"{name} forecast is not available."))
        elif not is_valid_measurement(value):
            problems.append((field, f"INVALID_{prefix}_DATA", f"{name} value from the forecast is not usable."))
        else:
            levels[component] = classify(value, bands)
            values[component] = value

    wind_adjusted, rule = (None, None)
    if "wind" in levels:
        wind_adjusted, rule = apply_load_rules(levels["wind"], load_weight_lbs)
    known = [level for level in (wind_adjusted, levels.get("rain"), levels.get("snow")) if level]
    highest = max_level(known)

    if not problems:
        status, level, lower_bound = COMPLETE, highest, None
    elif highest == RISK_NO_TRAVEL:
        status, level, lower_bound = INCOMPLETE, RISK_NO_TRAVEL, None
    else:
        status, level, lower_bound = INCOMPLETE, RISK_UNAVAILABLE, highest
    return levels, values, wind_adjusted, rule, problems, status, level, lower_bound


class RiskEngine:
    def __init__(self, load_weight_lbs):
        self.load_weight_lbs = validate_load_weight(load_weight_lbs)

    def classify_conditions(self, weather):
        _levels, _values, _wind, _rule, _problems, status, level, _lower = _assess(weather, self.load_weight_lbs)
        return level, score_of(level), status

    def evaluate_checkpoint(self, weather):
        load_weight_lbs = self.load_weight_lbs
        levels, values, wind_adjusted, rule, problems, status, level, lower_bound = _assess(weather, load_weight_lbs)
        return {
            "status": status,
            "level": level,
            "score": score_of(level),
            "wind_level": levels.get("wind"),
            "wind_adjusted_level": wind_adjusted,
            "rain_level": levels.get("rain"),
            "snow_level": levels.get("snow"),
            "known_lower_bound": lower_bound,
            "load_adjustment": _load_adjustment(rule, levels.get("wind"), load_weight_lbs),
            "reasons": _reasons(levels, values, wind_adjusted, rule, load_weight_lbs, problems, level),
            "missing_fields": [field for field, _code, _message in problems],
        }


def _load_adjustment(rule, wind_level, load_weight_lbs):
    if rule is None:
        return None
    number, band, load_above, adjusted, code = rule
    return {
        "applied": True,
        "rule": number,
        "rule_code": code,
        "from": wind_level,
        "to": adjusted,
        "load_weight_lbs": load_weight_lbs,
        "load_threshold_lbs": load_above,
        "description": f"Wind {_band_text(WIND_RISK_BANDS_MPH, band, 'mph')} with a load over "
        f"{_pounds(load_above)} lbs raises wind risk from {RISK_LABELS[wind_level]} to {RISK_LABELS[adjusted]}.",
    }


def _reasons(levels, values, wind_adjusted, rule, load_weight_lbs, problems, final_level):
    findings = []
    for position, (component, _field, bands, prefix, name, unit, decimals) in enumerate(_COMPONENTS):
        if component not in levels:
            continue
        level = levels[component]
        value_text = _display(values[component], bands, decimals)
        entries = [
            {
                "code": f"{prefix}_{level}",
                "message": f"{name} of {value_text} {unit} ({_band_text(bands, level, unit)}) "
                f"is {RISK_LABELS[level]} risk.",
            }
        ]
        effective = level
        if component == "wind" and rule is not None:
            _number, _band, load_above, adjusted, code = rule
            effective = wind_adjusted
            entries.append(
                {
                    "code": code,
                    "message": f"Load weight of {_pounds(load_weight_lbs)} lbs is over {_pounds(load_above)} lbs, "
                    f"raising wind risk from {RISK_LABELS[level]} to {RISK_LABELS[adjusted]} "
                    f"(load rule {_number}).",
                }
            )
        findings.append((-RISK_SCORES[effective], position, entries))
    findings.sort(key=lambda item: item[:2])
    known = [entry for _score, _position, entries in findings for entry in entries]
    missing = [{"code": code, "message": message} for _field, code, message in problems]
    return missing + known if final_level == RISK_UNAVAILABLE else known + missing


def _band_text(bands, level, unit):
    ordered = list(reversed(bands))
    decimals = 0 if unit == "mph" else 2

    def fmt(bound):
        return f"{bound:.{decimals}f}"

    if level == RISK_LOW:
        return f"below {fmt(ordered[0][1])} {unit}"
    for index, (band_level, bound, included) in enumerate(ordered):
        if band_level != level:
            continue
        lower = f"{fmt(bound)} {unit} or more" if included else f"above {fmt(bound)} {unit}"
        if index + 1 == len(ordered):
            return lower
        upper_bound, upper_included = ordered[index + 1][1], ordered[index + 1][2]
        start = fmt(bound) if included else f"above {fmt(bound)}"
        end = f"under {fmt(upper_bound)}" if upper_included else fmt(upper_bound)
        return f"{start} to {end} {unit}"
    raise ValueError(f"Unknown risk level {level!r}.")


def _display(value, bands, minimum_decimals):
    level = classify(value, bands)
    exact = Decimal(repr(float(value)))
    for decimals in range(minimum_decimals, 7):
        shown = exact.quantize(Decimal(1).scaleb(-decimals), rounding=ROUND_DOWN)
        if classify(float(shown), bands) == level:
            return str(shown)
    return repr(value)


def _pounds(value):
    if isinstance(value, int) or float(value).is_integer():
        return f"{int(value):,}"
    return f"{value:,.2f}".rstrip("0").rstrip(".")


__all__ = [
    "COMPLETE",
    "INCOMPLETE",
    "InvalidRiskInput",
    "RiskEngine",
    "RISK_LEVELS",
    "apply_load_rules",
    "classify_rain",
    "classify_snow",
    "classify_wind",
    "is_valid_measurement",
    "max_level",
    "score_of",
    "validate_load_weight",
]
