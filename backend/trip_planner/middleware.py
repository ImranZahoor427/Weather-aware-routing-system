import contextvars
import logging
import re
import time
import uuid

from django.conf import settings

from .exceptions import json_error_response

_request_id = contextvars.ContextVar("request_id", default="-")
access_logger = logging.getLogger("trip_planner.access")

_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f-\x9f  ]")
_BODY_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def current_request_id():
    return _request_id.get()


def sanitize_for_log(value, max_length=200):
    text = _CONTROL_CHARS.sub(lambda match: f"\\x{ord(match.group()):02x}", str(value))
    return text if len(text) <= max_length else text[: max_length - 1] + "…"


class RequestIdLogFilter(logging.Filter):
    def filter(self, record):
        record.request_id = _request_id.get()
        return True


_SECRET_PARAMS = re.compile(r"(?i)\b(api_?key|access_?token|token)=[^&\s'\"]+")
_AUTH_HEADER = re.compile(r"(?i)\b(authorization['\"]?\s*[:=]\s*['\"]?)[^\s'\",}]+")
_TRACEBACK_FORMATTER = logging.Formatter()


def redact_secrets(text):
    text = _SECRET_PARAMS.sub(lambda match: f"{match.group(1)}=[REDACTED]", text)
    text = _AUTH_HEADER.sub(lambda match: f"{match.group(1)}[REDACTED]", text)
    key = getattr(settings, "ORS_API_KEY", "")
    if key and len(key) >= 8:
        text = text.replace(key, "[REDACTED]")
    return text


class RedactSecretsFilter(logging.Filter):
    def filter(self, record):
        message = record.getMessage()
        redacted = redact_secrets(message)
        if redacted != message:
            record.msg, record.args = redacted, ()
        if record.exc_info and not record.exc_text:
            record.exc_text = _TRACEBACK_FORMATTER.formatException(record.exc_info)
        if record.exc_text:
            record.exc_text = redact_secrets(record.exc_text)
        return True


class StripTracebackFilter(logging.Filter):
    def filter(self, record):
        record.exc_info = None
        record.exc_text = None
        return True


class RequestContextMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request_id = uuid.uuid4().hex
        request.request_id = request_id
        token = _request_id.set(request_id)
        started = time.perf_counter()
        try:
            response = self.get_response(request)
            response["X-Request-ID"] = request_id
            self._log(request, response, (time.perf_counter() - started) * 1000)
            return response
        finally:
            _request_id.reset(token)

    @staticmethod
    def _log(request, response, duration_ms):
        status = response.status_code
        if status >= 500 and status != 501:
            level = logging.ERROR
        elif status >= 400:
            level = logging.WARNING
        else:
            level = logging.INFO
        code = getattr(response, "error_code", None)
        access_logger.log(
            level,
            "%s %s %s %.0fms%s",
            sanitize_for_log(request.method, 10),
            sanitize_for_log(request.path),
            status,
            duration_ms,
            f" error={code}" if code else "",
        )


class RequestBodyLimitMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method in _BODY_METHODS:
            rejection = self._check(request)
            if rejection is not None:
                return rejection
        return self.get_response(request)

    @staticmethod
    def _check(request):
        if request.META.get("HTTP_TRANSFER_ENCODING"):
            return json_error_response(
                request, 411, "LENGTH_REQUIRED", "Request bodies must be sent with a Content-Length header."
            )
        raw_length = request.META.get("CONTENT_LENGTH") or "0"
        try:
            length = int(raw_length)
        except ValueError:
            length = -1
        if length < 0:
            return json_error_response(request, 400, "INVALID_REQUEST", "The Content-Length header is invalid.")
        limit = settings.MAX_REQUEST_BODY_BYTES
        if length > limit:
            return json_error_response(
                request, 413, "PAYLOAD_TOO_LARGE", f"Request bodies must be at most {limit // 1024} KB."
            )
        return None
