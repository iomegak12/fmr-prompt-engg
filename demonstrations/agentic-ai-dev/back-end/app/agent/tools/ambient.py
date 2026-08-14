"""Ambient tools: where the caller is, what time it is, what the weather is doing.

All three run against keyless public APIs, so the service needs no extra
credentials: ip-api.com for geolocation, the standard library's ``zoneinfo`` for
time, and Open-Meteo for weather and geocoding.
"""

from __future__ import annotations

import json
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from langchain.tools import tool

from app.agent.telemetry import instrumented

HTTP_TIMEOUT = httpx.Timeout(10.0)
IP_LOOKUP_URL = "http://ip-api.com/json/"
GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

# Open-Meteo reports conditions as WMO weather codes.
WMO_CODES: dict[int, str] = {
    0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast",
    45: "fog", 48: "depositing rime fog", 51: "light drizzle", 53: "moderate drizzle",
    55: "dense drizzle", 61: "slight rain", 63: "moderate rain", 65: "heavy rain",
    66: "light freezing rain", 67: "heavy freezing rain", 71: "slight snowfall",
    73: "moderate snowfall", 75: "heavy snowfall", 77: "snow grains",
    80: "slight rain showers", 81: "moderate rain showers", 82: "violent rain showers",
    85: "slight snow showers", 86: "heavy snow showers", 95: "thunderstorm",
    96: "thunderstorm with slight hail", 99: "thunderstorm with heavy hail",
}


@tool
@instrumented
def get_current_location() -> str:
    """Get the caller's approximate current location from their public IP address.

    Returns city, region, country, latitude, longitude and IANA timezone. Use this
    when the user refers to "here", "my location", or asks about local conditions
    without naming a place.
    """
    with httpx.Client(timeout=HTTP_TIMEOUT) as client:
        resp = client.get(
            IP_LOOKUP_URL,
            params={"fields": "status,message,city,regionName,country,lat,lon,timezone"},
        )
        resp.raise_for_status()
        data = resp.json()

    if data.get("status") != "success":
        return f"Could not determine location: {data.get('message', 'unknown error')}"

    return json.dumps(
        {
            "city": data["city"],
            "region": data["regionName"],
            "country": data["country"],
            "latitude": data["lat"],
            "longitude": data["lon"],
            "timezone": data["timezone"],
        }
    )


@tool
@instrumented
def get_current_time(timezone: str | None = None) -> str:
    """Get the current date and time in a given IANA timezone.

    Args:
        timezone: IANA timezone name such as "Asia/Kolkata" or "America/New_York".
            If omitted, the caller's timezone is resolved from their IP address.
    """
    if timezone is None:
        with httpx.Client(timeout=HTTP_TIMEOUT) as client:
            resp = client.get(IP_LOOKUP_URL, params={"fields": "status,timezone"})
            resp.raise_for_status()
            payload = resp.json()
        timezone = payload.get("timezone", "UTC") if payload.get("status") == "success" else "UTC"

    try:
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError):
        return f"Unknown timezone '{timezone}'. Provide a valid IANA name, e.g. 'Asia/Kolkata'."

    now = datetime.now(zone)
    return json.dumps(
        {
            "timezone": timezone,
            "iso8601": now.isoformat(),
            "date": now.strftime("%A, %d %B %Y"),
            "time": now.strftime("%H:%M:%S"),
            "utc_offset": now.strftime("%z"),
        }
    )


@tool
@instrumented
def get_current_weather(
    latitude: float | None = None,
    longitude: float | None = None,
    place: str | None = None,
) -> str:
    """Get current weather conditions for a location.

    Provide either explicit coordinates or a place name to be geocoded. If neither
    is given, the caller's own location is resolved from their IP address.

    Args:
        latitude: Decimal latitude, e.g. 13.0827.
        longitude: Decimal longitude, e.g. 80.2707.
        place: A city or place name, e.g. "Chennai". Geocoded via Open-Meteo.
    """
    label = place
    with httpx.Client(timeout=HTTP_TIMEOUT) as client:
        if latitude is None or longitude is None:
            if place:
                geo = client.get(
                    GEOCODE_URL,
                    params={"name": place, "count": 1, "language": "en", "format": "json"},
                )
                geo.raise_for_status()
                results = geo.json().get("results") or []
                if not results:
                    return f"Could not geocode '{place}'. Try a larger nearby city."
                hit = results[0]
                latitude, longitude = hit["latitude"], hit["longitude"]
                label = f"{hit['name']}, {hit.get('country', '')}".strip(", ")
            else:
                loc = client.get(IP_LOOKUP_URL, params={"fields": "status,city,country,lat,lon"})
                loc.raise_for_status()
                data = loc.json()
                if data.get("status") != "success":
                    return "Could not determine your location; please name a city."
                latitude, longitude = data["lat"], data["lon"]
                label = f"{data['city']}, {data['country']}"

        forecast = client.get(
            FORECAST_URL,
            params={
                "latitude": latitude,
                "longitude": longitude,
                "current": (
                    "temperature_2m,relative_humidity_2m,apparent_temperature,"
                    "precipitation,weather_code,wind_speed_10m"
                ),
                "timezone": "auto",
            },
        )
        forecast.raise_for_status()
        payload = forecast.json()

    current = payload["current"]
    return json.dumps(
        {
            "location": label or f"{latitude:.4f}, {longitude:.4f}",
            "observed_at": current["time"],
            "conditions": WMO_CODES.get(current["weather_code"], "unknown"),
            "temperature_c": current["temperature_2m"],
            "feels_like_c": current["apparent_temperature"],
            "humidity_pct": current["relative_humidity_2m"],
            "precipitation_mm": current["precipitation"],
            "wind_speed_kmh": current["wind_speed_10m"],
        }
    )


AMBIENT_TOOLS = [get_current_location, get_current_time, get_current_weather]
