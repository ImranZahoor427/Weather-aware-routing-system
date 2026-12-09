from ipaddress import ip_address

from django.conf import settings
from rest_framework.throttling import SimpleRateThrottle


def _is_ip(value):
    try:
        ip_address(value)
    except ValueError:
        return False
    return True


def client_ip(request):
    remote_addr = request.META.get("REMOTE_ADDR", "")
    proxies = settings.TRUSTED_PROXY_COUNT
    if proxies > 0:
        hops = [hop.strip() for hop in request.META.get("HTTP_X_FORWARDED_FOR", "").split(",") if hop.strip()]
        if len(hops) >= proxies and _is_ip(hops[-proxies]):
            return hops[-proxies]
    return remote_addr or "unknown"


class ScopedClientThrottle(SimpleRateThrottle):
    scope = None

    def get_rate(self):
        return settings.API_THROTTLE_RATES.get(self.scope)

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": client_ip(request)}


class GeneralApiThrottle(ScopedClientThrottle):
    scope = "api"


class GeocodingThrottle(ScopedClientThrottle):
    scope = "geocoding"


class TripPlanningThrottle(ScopedClientThrottle):
    scope = "trip_planning"


class CheckpointRecalculationThrottle(ScopedClientThrottle):
    scope = "checkpoints"


class CorridorForecastThrottle(ScopedClientThrottle):
    scope = "forecast"
