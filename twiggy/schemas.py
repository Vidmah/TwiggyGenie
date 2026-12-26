import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Diet = Literal["veg", "nonveg", "jain", "eggetarian"]
City = Literal["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]
Budget = Annotated[int, Field(strict=True, ge=1, le=100000)]
Quantity = Annotated[int, Field(strict=True, ge=0, le=99)]
Allergens = Annotated[list[Annotated[str, Field(min_length=1, max_length=50)]], Field(max_length=40)]


def normalize_allergen(v):
    v = re.sub(r"[\s-]+", "_", v.strip().lower())
    return {
        "peanuts": "peanut", "groundnuts": "peanut", "groundnut": "peanut",
        "tree_nuts": "tree_nut", "nuts": "tree_nut", "milk": "dairy",
        "eggs": "egg", "soya": "soy", "prawn": "shellfish", "shrimp": "shellfish",
    }.get(v, v)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class EvalProfile(Input):
    diet: Diet
    allergens: Allergens
    city: City
    budget: Budget | None = None

    @field_validator("allergens")
    @classmethod
    def canonical(cls, values):
        return sorted({normalize_allergen(v) for v in values})


class Profile(EvalProfile):
    address: Annotated[str, Field(max_length=350)] = ""
    lat: Annotated[float, Field(ge=-90, le=90)] | None = None
    lng: Annotated[float, Field(ge=-180, le=180)] | None = None

    @model_validator(mode="after")
    def coordinates(self):
        if (self.lat is None) != (self.lng is None):
            raise ValueError("Both coordinates are required when specifying a location")
        return self


class Credentials(Input):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)
    email: Annotated[str, Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
    password: Annotated[str, Field(min_length=10, max_length=256)]


class Signup(Credentials):
    profile: Profile


class RestaurantSource(Input):
    id: Annotated[str, Field(pattern=r"^R\d{3}$")]
    name: Annotated[str, Field(min_length=1)]
    city: City
    cuisine: Annotated[str, Field(min_length=1)]
    description: str
    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]
    rating: Annotated[float, Field(ge=0, le=5)]
    open_hours: Annotated[str, Field(pattern=r"^\d{2}:\d{2}-\d{2}:\d{2}$")]
    is_open: bool
    price_band: Annotated[int, Field(ge=1, le=4)]


class DishSource(Input):
    id: Annotated[str, Field(pattern=r"^D\d{4}$")]
    restaurant_id: Annotated[str, Field(pattern=r"^R\d{3}$")]
    name: Annotated[str, Field(min_length=1)]
    veg_type: Literal["veg", "egg", "nonveg"]
    jain_friendly: bool
    spice_level: Annotated[int, Field(ge=0, le=5)]
    allergens: Allergens
    price: Budget
    prep_minutes: Annotated[int, Field(gt=0, le=180)]
    rating: Annotated[float, Field(ge=0, le=5)]


class Filters(Input):
    query: Annotated[str, Field(max_length=100)] = ""
    diet: Diet | None = None
    avoid_allergens: Allergens = Field(default_factory=list)
    max_price: Annotated[int, Field(ge=1, le=100000)] | None = None
    max_budget: Annotated[int, Field(ge=1, le=100000)] | None = None
    max_delivery_minutes: Annotated[int, Field(ge=1, le=240)] | None = None
    min_spice_level: Annotated[int, Field(ge=0, le=5)] | None = None
    max_spice_level: Annotated[int, Field(ge=0, le=5)] | None = None
    limit: Annotated[int, Field(ge=1, le=100)] = 30


class Search(Filters):
    city: City | None = None
    cuisine: Annotated[str, Field(max_length=60)] = ""
    min_rating: Annotated[float, Field(ge=0, le=5)] = 0
    is_open: bool | None = True


class Menu(Filters):
    restaurant_id: Annotated[str, Field(min_length=1, max_length=24)]


class PreviewInput(Input):
    max_budget: Budget | None = None
    max_delivery_minutes: Annotated[int, Field(ge=1, le=240)] | None = None
    diet: Diet | None = None
    avoid_allergens: Allergens = Field(default_factory=list)


class ChangeCart(PreviewInput):
    dish_id: Annotated[str, Field(min_length=1, max_length=24)]
    quantity: Quantity = 1
    operation: Literal["add", "set", "remove", "replace"] = "add"
    replace_dish_id: Annotated[str, Field(min_length=1, max_length=24)] | None = None

    @model_validator(mode="after")
    def change_shape(self):
        if self.operation == "replace":
            if not self.replace_dish_id or self.replace_dish_id == self.dish_id:
                raise ValueError("Replacement requires a different cart item ID")
        elif self.replace_dish_id is not None:
            raise ValueError("Replacement item ID requires the replace operation")
        return self


class PlaceInput(Input):
    confirmation_id: Annotated[str, Field(min_length=1, max_length=160)]
    confirm_high_value: bool = False


class LocationInput(Input):
    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]


class DeliveryInput(Input):
    city: City
    address: Annotated[str, Field(min_length=8, max_length=350)]
    location: LocationInput | None = None


class OrderInput(Input):
    order_id: Annotated[str, Field(min_length=1, max_length=80)]


class DishView(BaseModel):
    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str] | None
    price: int
    prep_minutes: int
    rating: float
    eta_minutes: int
    delivery_fee: int
    eligible: bool


class RestaurantView(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    lat: float
    lng: float
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    eta_minutes: int
    min_price: int


class SearchResult(BaseModel):
    restaurants: list[RestaurantView]


class MenuResult(BaseModel):
    restaurant: RestaurantView
    dishes: list[DishView]


class Item(DishView):
    quantity: int
    line_total: int


class Cart(BaseModel):
    cart_id: str
    version: int
    restaurant_id: str | None
    restaurant_name: str | None
    items: list[Item]
    subtotal: int
    delivery_fee: int
    total: int
    budget: int | None
    budget_ok: bool
    dietary_ok: bool
    eta_minutes: int
    currency: Literal["INR"] = "INR"


class Preview(Cart):
    confirmation_id: str
    expires_at: float
    requires_additional_confirmation: bool


class OrderView(BaseModel):
    order_id: str
    status: Literal["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]
    placed_at: float
    estimated_delivery_at: float
    cart: Cart
    payment_mode: Literal["simulated", "stripe_test", "demo"] = "simulated"
