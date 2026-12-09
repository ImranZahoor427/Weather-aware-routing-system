import math
import unicodedata

from django.conf import settings

from ..exceptions import ProviderNotConfigured
from ..validators import is_disallowed_char
from .http_client import ProviderHttpClient, get_shared_client


def auth_headers():
    key = settings.ORS_API_KEY
    if not key:
        raise ProviderNotConfigured("Location search and routing are not configured on the server.")
    return {"Authorization": key}


def ors_client(name):
    return get_shared_client(name, lambda: ProviderHttpClient(name=name, base_url=settings.ORS_BASE_URL))


def clean_text(value, max_length):
    if not isinstance(value, str):
        return None
    text = unicodedata.normalize("NFC", value)
    text = "".join(char for char in text if not is_disallowed_char(char))
    text = " ".join(text.split())
    if not text:
        return None
    return text[:max_length]


def finite_number(value, *, minimum=None):
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    if minimum is not None and value < minimum:
        return None
    return value


def index_value(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None
