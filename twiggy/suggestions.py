from datetime import datetime
from functools import lru_cache
import math
import re
import time
from typing import Literal
from zoneinfo import ZoneInfo

import httpx
from fastapi import Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy import select

from . import commerce as c, db, schemas as s
from .delivery import CENTERS

INDIA = ZoneInfo("Asia/Kolkata")
MEALS = (
    (11, "Breakfast", r"idli|dosa|uttapam|vada|poha|upma|paratha"),
    (16, "Lunch", r"thali|biryani|pulao|rice|dal|roti|rajma"),
    (19, "Evening snacks", r"chaat|puri|samosa|vada|tikki|momo|bhel"),
    (24, "Dinner", r"curry|dal|biryani|korma|makhani|thali|noodles"),
)
WEATHER_MATCH = {
    "Rain": r"soup|samosa|pakor|vada|momo|curry",
    "Hot": r"lassi|kulfi|ice cream|custard|salad|fruit|raita",
    "Cool": r"soup|dal|rasam|curry|biryani|noodles",
}


class Weather(BaseModel):
    temperature: int
    condition: Literal["Rain", "Hot", "Cool", "Mild"]


class Suggestion(s.DishView):
    restaurant_name: str
    cuisine: str
    reason: str


class Picks(BaseModel):
    city: s.City
    meal: str
    weather: Weather | None
    dishes: list[Suggestion]


@lru_cache(maxsize=24)
def city_weather(city, time_window):
    lat, lon = CENTERS[city]
    try:
        response = httpx.get("https://api.open-meteo.com/v1/forecast", params={
            "latitude": lat, "longitude": lon, "current": "temperature_2m,weather_code",
        }, timeout=2.0)
        response.raise_for_status()
        weather = response.json()["current"]
        temperature = float(weather["temperature_2m"])
        code = int(weather["weather_code"])
        if not math.isfinite(temperature) or not -50 <= temperature <= 60:
            return None
        condition = ("Rain" if code in {51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99}
                     else "Hot" if temperature >= 30 else "Cool" if temperature < 19 else "Mild")
        return Weather(temperature=round(temperature), condition=condition)
    except (httpx.HTTPError, KeyError, TypeError, ValueError, OverflowError):
        return None


def recommend(engine, uid, city, now):
    with db.transaction(engine) as session:
        user = session.get(db.User, uid) if uid else db.User(
            profile=s.Profile(city=city, diet="nonveg", allergens=[]).model_dump(), restrictions={}
        )
        city = user.profile["city"]
        rows = session.execute(select(db.Restaurant, db.Dish).join(db.Dish).where(db.Restaurant.city == city)).all()
        menus = {}
        for restaurant, dish in rows:
            if restaurant.data["is_open"]:
                menus.setdefault(restaurant, []).append(dish)
        cart = c.read_cart(session, user) if uid else None
        candidates = []
        for restaurant, dishes in menus.items():
            if cart and cart.restaurant_id and cart.restaurant_id != restaurant.id:
                continue
            for dish in c.filter_dishes(dishes, restaurant.data, user, s.Filters(limit=100)):
                if cart and cart.budget is not None and cart.total + dish.price + (0 if cart.items else dish.delivery_fee) > cart.budget:
                    continue
                candidates.append((dish, restaurant.data["name"], restaurant.data["cuisine"]))
    weather = city_weather(city, int(time.time() // 600))
    hour = now.hour
    meal, meal_pattern = next((label, pattern) for end, label, pattern in MEALS if hour < end)
    if hour < 5:
        meal, meal_pattern = "Late-night picks", r"dosa|noodles|rice|sandwich|roll"
    weather_pattern = WEATHER_MATCH.get(weather.condition, "") if weather else ""
    ranked = []
    for dish, name, cuisine in candidates:
        meal_match = bool(re.search(meal_pattern, dish.name, re.I))
        weather_match = bool(weather_pattern and re.search(weather_pattern, dish.name, re.I))
        reason = ({"Rain": "Rainy-day comfort", "Hot": "A pick for warm weather", "Cool": "A pick for cool weather"}[weather.condition]
                  if weather_match else f"{meal} pick" if meal_match else "Top-rated nearby")
        ranked.append((-(2 * weather_match + meal_match), -dish.rating, dish.eta_minutes, dish.id,
                       Suggestion(**dish.model_dump(), restaurant_name=name, cuisine=cuisine, reason=reason)))
    picks = []
    seen = set()
    for *_, dish in sorted(ranked):
        label = dish.name.casefold()
        if label not in seen:
            picks.append(dish)
            seen.add(label)
        if len(picks) == 3:
            break
    return Picks(city=city, meal=meal, weather=weather, dishes=picks)


def register_suggestions(app, engine, optional, rate_limit):
    @app.get("/api/suggestions", response_model=Picks)
    def suggestions(request: Request, response: Response, city: s.City = "Bengaluru", uid=Depends(optional)):
        rate_limit(request, "suggestions", 90)
        response.headers["Cache-Control"] = "no-store"
        return recommend(engine, uid, city, datetime.now(INDIA))
