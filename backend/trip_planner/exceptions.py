import math

from django.http import JsonResponse
from rest_framework import exceptions as drf
from rest_framework import status
from rest_framework.views import exception_handler as drf_exception_handler


class ApiError(drf.APIException):
    error_code = "INTERNAL_ERROR"

    def __init__(self, detail=None, code=None, *, details=None):
        super().__init__(detail, code)
        self.error_details = details


class NotImplementedYet(ApiError):
    status_code = status.HTTP_501_NOT_IMPLEMENTED
    error_code = "NOT_IMPLEMENTED"
    default_detail = "This feature is not available yet."


class ForecastOutOfRange(ApiError):
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    error_code = "FORECAST_OUT_OF_RANGE"
    default_detail = "The trip extends beyond the available weather forecast."


class ForecastUnavailable(ApiError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    error_code = "FORECAST_UNAVAILABLE"
    default_detail = "Weather forecasts are currently unavailable. Please try again shortly."


class ProviderNotConfigured(ApiError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    error_code = "PROVIDER_NOT_CONFIGURED"
    default_detail = "A required data provider is not configured on the server."


class NoRouteFound(ApiError):
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    error_code = "NO_ROUTE_FOUND"
    default_detail = "No truck route could be found between these locations."


class ProviderAuthenticationFailed(ApiError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    error_code = "PROVIDER_AUTH_FAILED"
    default_detail = "A data provider rejected the server's credentials. Please try again later."


class RouteDataExpired(ApiError):
    status_code = status.HTTP_410_GONE
    error_code = "ROUTE_DATA_EXPIRED"
    default_detail = "The stored route data for this trip has expired. Find routes again to continue."


class RouteAnalysisError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


class UpstreamError(ApiError):
    status_code = status.HTTP_502_BAD_GATEWAY
    error_code = "UPSTREAM_ERROR"
    default_detail = "An external data provider returned an error."


class UpstreamHttpError(UpstreamError):
    def __init__(self, upstream_status=None, provider_code=None, provider_message=None):
        super().__init__()
        self.upstream_status = upstream_status
        self.provider_code = provider_code
        self.provider_message = provider_message


class InvalidUpstreamResponse(UpstreamError):
    error_code = "INVALID_UPSTREAM_RESPONSE"
    default_detail = "An external data provider returned an invalid response."


class UpstreamUnavailable(UpstreamError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    error_code = "UPSTREAM_UNAVAILABLE"
    default_detail = "An external data provider is currently unavailable. Please try again shortly."


class UpstreamTimeout(UpstreamError):
    status_code = status.HTTP_504_GATEWAY_TIMEOUT
    error_code = "UPSTREAM_TIMEOUT"
    default_detail = "An external data provider took too long to respond. Please try again."


class UpstreamRateLimited(UpstreamError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    error_code = "UPSTREAM_RATE_LIMITED"
    default_detail = "An external data provider's usage limit was reached. Please try again shortly."

    def __init__(self, retry_after=None):
        super().__init__()
        self.wait = math.ceil(retry_after) if retry_after else None


_DRF_ERRORS = {
    drf.ParseError: ("INVALID_REQUEST", "The request body is not valid JSON."),
    drf.ValidationError: ("VALIDATION_ERROR", "Please provide valid input."),
    drf.NotFound: ("NOT_FOUND", "The requested resource was not found."),
    drf.MethodNotAllowed: ("METHOD_NOT_ALLOWED", "This endpoint does not support that HTTP method."),
    drf.NotAcceptable: ("NOT_ACCEPTABLE", "This endpoint only returns application/json."),
    drf.UnsupportedMediaType: ("UNSUPPORTED_MEDIA_TYPE", "Request bodies must be sent as application/json."),
    drf.Throttled: ("RATE_LIMITED", "Too many requests. Please wait before trying again."),
    drf.NotAuthenticated: ("FORBIDDEN", "You do not have access to this resource."),
    drf.AuthenticationFailed: ("FORBIDDEN", "You do not have access to this resource."),
    drf.PermissionDenied: ("FORBIDDEN", "You do not have access to this resource."),
}


def error_payload(code, message, details=None, request_id=None):
    return {"error": {"code": code, "message": message, "details": details, "request_id": request_id}}


def json_error_response(request, status_code, code, message, details=None):
    response = JsonResponse(
        error_payload(code, message, details, getattr(request, "request_id", None)), status=status_code
    )
    response.error_code = code
    return response


def _describe(exc, response):
    if isinstance(exc, ApiError):
        return exc.error_code, str(exc.detail), exc.error_details

    for exc_type, (code, message) in _DRF_ERRORS.items():
        if isinstance(exc, exc_type):
            break
    else:
        code, message = "REQUEST_ERROR", "The request could not be processed."

    details = None
    if isinstance(exc, drf.ValidationError):
        details = response.data if isinstance(response.data, dict) else {"non_field_errors": response.data}
    elif isinstance(exc, drf.Throttled) and exc.wait is not None:
        retry_after = math.ceil(exc.wait)
        details = {"retry_after_seconds": retry_after}
        message = f"Too many requests. Please try again in {retry_after} seconds."
    return code, message, details


def api_exception_handler(exc, context):
    response = drf_exception_handler(exc, context)
    if response is None:
        return None

    request = context.get("request")
    code, message, details = _describe(exc, response)
    response.data = error_payload(code, message, details, getattr(request, "request_id", None))
    response.error_code = code
    response._has_been_logged = True
    return response
