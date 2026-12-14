from rest_framework.response import Response
from rest_framework.views import APIView

from .serializers import (
    CheckpointRecalculationSerializer,
    CorridorForecastSerializer,
    LocationSearchQuerySerializer,
    TripPlanRequestSerializer,
)
from .services.geocoding_service import GeocodingService
from .services.heatmap_service import CorridorForecastService
from .services.trip_service import TripPlannerService
from .throttles import (
    CheckpointRecalculationThrottle,
    CorridorForecastThrottle,
    GeneralApiThrottle,
    GeocodingThrottle,
    TripPlanningThrottle,
)

PRIVATE = {"Cache-Control": "no-store"}


class HealthView(APIView):
    throttle_classes = []

    def get(self, request):
        return Response({"status": "ok"}, headers={"Cache-Control": "no-store"})


class LocationSearchView(APIView):
    throttle_classes = [GeneralApiThrottle, GeocodingThrottle]

    def get(self, request):
        serializer = LocationSearchQuerySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        return Response(GeocodingService().search(serializer.validated_data["q"]), headers=PRIVATE)


class TripPlanView(APIView):
    throttle_classes = [GeneralApiThrottle, TripPlanningThrottle]

    def post(self, request):
        serializer = TripPlanRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(TripPlannerService().plan(serializer.validated_data), headers=PRIVATE)


class CheckpointRecalculationView(APIView):
    throttle_classes = [GeneralApiThrottle, CheckpointRecalculationThrottle]

    def post(self, request):
        serializer = CheckpointRecalculationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        result = TripPlannerService().recalculate(
            data["route_set_id"],
            data["sampling_interval_miles"],
            data["departure_time_utc"],
            data.get("load_weight_lbs"),
            refresh_weather=data["refresh_weather"],
        )
        return Response(result, headers=PRIVATE)


class CorridorForecastView(APIView):
    throttle_classes = [GeneralApiThrottle, CorridorForecastThrottle]

    def post(self, request):
        serializer = CorridorForecastSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        result = CorridorForecastService().forecast(
            data["route_set_id"], data.get("load_weight_lbs"), refresh=data["refresh"]
        )
        return Response(result, headers=PRIVATE)
