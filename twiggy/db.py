import os
import time
from contextlib import contextmanager

from sqlalchemy import CheckConstraint, ForeignKey, Integer, JSON, String, create_engine, event, update
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column


class Base(DeclarativeBase):
    pass


class Restaurant(Base):
    __tablename__ = "restaurants"
    id: Mapped[str] = mapped_column(String(24), primary_key=True)
    city: Mapped[str] = mapped_column(index=True)
    data: Mapped[dict] = mapped_column(JSON)


class Dish(Base):
    __tablename__ = "dishes"
    id: Mapped[str] = mapped_column(String(24), primary_key=True)
    restaurant_id: Mapped[str] = mapped_column(ForeignKey("restaurants.id"), index=True)
    data: Mapped[dict] = mapped_column(JSON)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    email: Mapped[str | None] = mapped_column(unique=True)
    password_hash: Mapped[str | None]
    profile: Mapped[dict] = mapped_column(JSON)
    cart_version: Mapped[int] = mapped_column(default=0)
    request_budget: Mapped[int | None]
    restrictions: Mapped[dict] = mapped_column(JSON, default=dict)


class Token(Base):
    __tablename__ = "sessions"
    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires: Mapped[float]


class CartLine(Base):
    __tablename__ = "cart_lines"
    __table_args__ = (CheckConstraint("quantity BETWEEN 1 AND 99"),)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    dish_id: Mapped[str] = mapped_column(ForeignKey("dishes.id"), primary_key=True)
    quantity: Mapped[int]


class CartShare(Base):
    __tablename__ = "cart_shares"
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    restaurant_id: Mapped[str] = mapped_column(ForeignKey("restaurants.id"))
    invite_digest: Mapped[str] = mapped_column(String(64), unique=True)
    expires: Mapped[float]


class Confirmation(Base):
    __tablename__ = "confirmations"
    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    version: Mapped[int]
    snapshot: Mapped[dict] = mapped_column(JSON)
    expires: Mapped[float]
    consumed: Mapped[bool] = mapped_column(default=False)


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    confirmation_digest: Mapped[str] = mapped_column(ForeignKey("confirmations.digest"), unique=True)
    snapshot: Mapped[dict] = mapped_column(JSON)
    created: Mapped[float]
    status: Mapped[str] = mapped_column(index=True)


class PaymentAttempt(Base):
    __tablename__ = "payment_attempts"
    confirmation_digest: Mapped[str] = mapped_column(ForeignKey("confirmations.digest", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    checkout_id: Mapped[str] = mapped_column(String(200), unique=True)
    checkout_url: Mapped[str]
    amount: Mapped[int]
    status: Mapped[str]
    intent_id: Mapped[str | None] = mapped_column(String(200), unique=True)
    reserved_at: Mapped[float | None]


def make_engine(url: str):
    url = url.replace("postgres://", "postgresql+psycopg://", 1) if url.startswith("postgres://") else url
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    engine = create_engine(url, pool_pre_ping=True)
    if engine.dialect.name == "sqlite":
        @event.listens_for(engine, "connect")
        def sqlite_config(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA busy_timeout=10000")
    return engine


engine = make_engine(os.getenv("DATABASE_URL", "sqlite:///twiggy.sqlite3"))


@contextmanager
def transaction(db, uid=None, *, lock=False):
    with Session(db, expire_on_commit=False) as session, session.begin():
        if lock:
            # Acquire the owner write lock before any reads. SQLite serializes writes;
            # PostgreSQL locks this user's row for the duration of the transaction.
            lock_user(session, uid)
        yield session


def lock_user(session, uid):
    session.execute(update(User).where(User.id == uid).values(cart_version=User.cart_version))


STAGES = ("PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED")


def advance(order: Order):
    if order.status not in STAGES[:-1]:
        return
    elapsed = time.time() - order.created
    tick = max(1, int(os.getenv("ORDER_TICK_SECONDS", "30")))
    eta_seconds = order.snapshot["eta_minutes"] * 60
    schedule = (min(tick, eta_seconds * .1), min(2 * tick, eta_seconds * .2),
                max(min(3 * tick, eta_seconds * .45), eta_seconds * .55), eta_seconds)
    latest = max(STAGES.index(order.status), sum(elapsed >= threshold for threshold in schedule))
    order.status = STAGES[latest]
