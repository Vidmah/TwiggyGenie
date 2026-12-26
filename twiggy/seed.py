"""Validate and import the unchanged challenge catalog from its original ZIP."""
import argparse
from collections import Counter
import json
from pathlib import Path
import zipfile

from pydantic import ValidationError
from sqlalchemy import select

from . import db
from .schemas import DishSource, RestaurantSource

DEFAULT_DATA = Path(__file__).resolve().parents[1] / "data" / "twiggy_genie_v1.zip"


def read_data(path=DEFAULT_DATA):
    with zipfile.ZipFile(path) as archive:
        return tuple(json.loads(archive.read(f"twiggy_genie_v1/{name}.json"))
                     for name in ("restaurants", "dishes", "intents"))


def validate(path=DEFAULT_DATA):
    restaurants, dishes, intents = read_data(path)
    errors = []
    for rows, model, expected, prefix, width in (
        (restaurants, RestaurantSource, 120, "R", 3),
        (dishes, DishSource, 3000, "D", 4),
    ):
        if len(rows) != expected:
            errors.append(f"{model.__name__}: expected {expected}, found {len(rows)}")
        for i, row in enumerate(rows):
            try:
                model.model_validate(row, strict=True)
            except ValidationError as exc:
                errors.append(f"{model.__name__}[{i}]: {exc}")
        counts = Counter(row.get("id") for row in rows)
        errors.extend(f"{model.__name__}: duplicate ID {key}" for key, n in counts.items() if n > 1)
        expected_ids = {f"{prefix}{index:0{width}d}" for index in range(1, expected + 1)}
        if counts.keys() != expected_ids:
            missing = sorted(expected_ids - counts.keys())
            unexpected = sorted(map(repr, counts.keys() - expected_ids))
            errors.append(f"{model.__name__}: IDs must be {prefix}{1:0{width}d}–{prefix}{expected:0{width}d} "
                          f"(missing: {', '.join(missing[:5]) or 'none'}; "
                          f"unexpected: {', '.join(unexpected[:5]) or 'none'})")
    if errors:
        raise ValueError("\n".join(errors))
    restaurant_ids = {row["id"] for row in restaurants}
    counts = Counter(row["restaurant_id"] for row in dishes)
    for rid in set(counts) | restaurant_ids:
        if rid not in restaurant_ids or counts[rid] != 25:
            errors.append(f"Restaurant {rid}: invalid restaurant relationship or menu size ({counts[rid]})")
    if {row.get("id") for row in intents} != set(range(1, 41)) or len(intents) != 40:
        errors.append("Missing or duplicate intent IDs")
    if errors:
        raise ValueError("\n".join(errors))
    return restaurants, dishes


def seed(engine=db.engine, path=DEFAULT_DATA):
    restaurants, dishes = validate(path)
    with db.transaction(engine) as session:
        existing = set(session.scalars(select(db.Restaurant.id)))
        for row in restaurants:
            entity = session.get(db.Restaurant, row["id"]) if row["id"] in existing else None
            if entity:
                entity.city, entity.data = row["city"], row
            else:
                session.add(db.Restaurant(id=row["id"], city=row["city"], data=row))
        session.flush()
        existing = set(session.scalars(select(db.Dish.id)))
        for row in dishes:
            entity = session.get(db.Dish, row["id"]) if row["id"] in existing else None
            if entity:
                entity.restaurant_id, entity.data = row["restaurant_id"], row
            else:
                session.add(db.Dish(id=row["id"], restaurant_id=row["restaurant_id"], data=row))
    return len(restaurants), len(dishes)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATA)
    args = parser.parse_args()
    print("Imported %d restaurants and %d dishes; no schema or relationship errors." % seed(path=args.dataset))
