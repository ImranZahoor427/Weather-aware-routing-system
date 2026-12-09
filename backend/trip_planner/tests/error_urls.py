from django.urls import include, path

from config.urls import handler400, handler403, handler404, handler500  # noqa: F401


def crash(request):
    raise RuntimeError(r"internal detail C:\secret\path ORS_API_KEY=leak")


urlpatterns = [
    path("api/v1/", include("trip_planner.urls")),
    path("crash/", crash),
]
