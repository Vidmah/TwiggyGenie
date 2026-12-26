import math

CENTERS = {
    "Bengaluru": (12.9716, 77.5946), "Mumbai": (19.0760, 72.8777),
    "Delhi": (28.6139, 77.2090), "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707), "Pune": (18.5204, 73.8567),
}
SERVICE_RADIUS_KM = 30


def distance_km(lat1, lng1, lat2, lng2):
    a, b = math.radians(lat1), math.radians(lat2)
    h = math.sin((a - b) / 2) ** 2 + math.cos(a) * math.cos(b) * math.sin(math.radians(lng1 - lng2) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(min(1, h)))


def detect_city(lat, lng):
    distance, city = min((distance_km(lat, lng, *point), city) for city, point in CENTERS.items())
    return city if distance <= SERVICE_RADIUS_KM else None


def serves(restaurant, profile):
    lat, lng = profile.get("lat"), profile.get("lng")
    return (lat is None or lng is None or
            distance_km(restaurant["lat"], restaurant["lng"], lat, lng) <= SERVICE_RADIUS_KM)
