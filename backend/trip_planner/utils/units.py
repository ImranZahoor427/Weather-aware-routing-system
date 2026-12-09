import math
from decimal import Decimal, localcontext

METERS_PER_MILE = 1609.344
MM_PER_INCH = 25.4
CM_PER_INCH = 2.54
KMH_PER_MPH = 1.609344
MS_PER_MPH = 0.44704
KNOT_MPH = 1852 / 1609.344


class UnsupportedUnitError(ValueError):
    pass
_ONE = Decimal(1)
_WIND_TO_MPH = {
    "mp/h": (_ONE, _ONE),
    "mph": (_ONE, _ONE),
    "km/h": (_ONE, Decimal("1.609344")),
    "kmh": (_ONE, Decimal("1.609344")),
    "m/s": (_ONE, Decimal("0.44704")),
    "ms": (_ONE, Decimal("0.44704")),
    "kn": (Decimal(1852), Decimal("1609.344")),
    "knots": (Decimal(1852), Decimal("1609.344")),
}

_DEPTH_TO_INCHES = {
    "mm": (_ONE, Decimal("25.4")),
    "cm": (_ONE, Decimal("2.54")),
    "inch": (_ONE, _ONE),
    "in": (_ONE, _ONE),
}
_PRECISION = 34


def meters_to_miles(meters):
    return meters / METERS_PER_MILE


def miles_to_meters(miles):
    return miles * METERS_PER_MILE


def is_supported_wind_unit(unit):
    return unit in _WIND_TO_MPH


def is_supported_depth_unit(unit):
    return unit in _DEPTH_TO_INCHES


def wind_speed_to_mph(value, unit):
    return _convert(value, unit, _WIND_TO_MPH)


def depth_to_inches(value, unit):
    return _convert(value, unit, _DEPTH_TO_INCHES)


def depth_sum_to_inches(measurements):
    with localcontext(prec=_PRECISION):
        exact = [_exact(value, unit, _DEPTH_TO_INCHES) for value, unit in measurements]
        if any(value is None for value in exact):
            return None
        return float(sum(exact, Decimal(0)))


def accumulation_to_hourly_rate(inches, hours=1.0):
    if inches is None:
        return None
    if not hours > 0:
        raise ValueError("The accumulation period must be positive.")
    return inches / hours


def _convert(value, unit, factors):
    with localcontext(prec=_PRECISION):
        exact = _exact(value, unit, factors)
        return None if exact is None else float(exact)


def _exact(value, unit, factors):
    if unit not in factors:
        raise UnsupportedUnitError(f"Unsupported unit {unit!r}.")
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        raise ValueError("Measurements must be finite numbers.")
    if value < 0:
        raise ValueError("Measurements must not be negative.")
    multiplier, divisor = factors[unit]
    return Decimal(repr(float(value))) * multiplier / divisor
