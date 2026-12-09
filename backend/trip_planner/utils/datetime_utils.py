from datetime import UTC, datetime


def utc_now():
    return datetime.now(UTC)


def to_utc_iso(value):
    if value.tzinfo is None:
        raise ValueError("Naive datetimes are not allowed; attach a timezone first.")
    return value.astimezone(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
