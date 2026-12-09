from django.urls import include, path

from trip_planner.exceptions import json_error_response

urlpatterns = [
    path("api/v1/", include("trip_planner.urls")),
]


def bad_request(request, exception=None):
    return json_error_response(request, 400, "BAD_REQUEST", "The request could not be processed.")


def permission_denied(request, exception=None):
    return json_error_response(request, 403, "FORBIDDEN", "You do not have access to this resource.")


def not_found(request, exception=None):
    return json_error_response(request, 404, "NOT_FOUND", "The requested resource was not found.")


def server_error(request):
    return json_error_response(request, 500, "INTERNAL_ERROR", "An unexpected server error occurred.")


def csrf_failure(request, reason=""):
    return json_error_response(request, 403, "FORBIDDEN", "The request failed cross-site request forgery checks.")


handler400 = bad_request
handler403 = permission_denied
handler404 = not_found
handler500 = server_error
