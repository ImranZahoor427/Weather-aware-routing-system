from django.urls import path

from .views import CheckpointRecalculationView, CorridorForecastView, HealthView, LocationSearchView, TripPlanView

app_name = "trip_planner"

urlpatterns = [
    path("health/", HealthView.as_view(), name="health"),
    path("geocoding/search/", LocationSearchView.as_view(), name="geocoding-search"),
    path("trips/plan/", TripPlanView.as_view(), name="trip-plan"),
    path("trips/checkpoints/", CheckpointRecalculationView.as_view(), name="trip-checkpoints"),
    path("trips/forecast/", CorridorForecastView.as_view(), name="trip-forecast"),
]
