import secrets
import time
import uuid

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from . import db
from .commerce import Problem, digest

passwords = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
DUMMY_HASH = passwords.hash(secrets.token_hex(32))


def issue_token(session, uid, *, evaluation=False):
    raw = secrets.token_urlsafe(32)
    session.add(db.Token(digest=digest(raw), user_id=uid, expires=time.time() + (7200 if evaluation else 43200)))
    return {"token": raw}


def create_user(engine, profile, *, credentials=None):
    try:
        with db.transaction(engine) as session:
            user = db.User(id=uuid.uuid4().hex, profile=profile.model_dump(),
                           email=credentials.email.lower() if credentials else None,
                           password_hash=passwords.hash(credentials.password) if credentials else None)
            session.add(user)
            session.flush()
            return issue_token(session, user.id, evaluation=credentials is None)
    except IntegrityError as exc:
        raise Problem("This account could not be created", 409) from exc


def login(engine, credentials):
    with db.transaction(engine) as session:
        user = session.scalar(select(db.User).where(db.User.email == credentials.email.lower()))
        try:
            passwords.verify(user.password_hash if user else DUMMY_HASH, credentials.password)
        except VerifyMismatchError as exc:
            raise Problem("Invalid email or password", 401) from exc
        if not user:
            raise Problem("Invalid email or password", 401)
        return issue_token(session, user.id)


def bearer(header):
    scheme, _, value = (header or "").partition(" ")
    if scheme.lower() != "bearer" or not value or len(value) > 160:
        raise Problem("A valid bearer token is required", 401)
    return value


def authenticate(engine, header):
    raw = bearer(header)
    with db.transaction(engine) as session:
        token = session.get(db.Token, digest(raw))
        if not token or token.expires <= time.time():
            raise Problem("A valid bearer token is required", 401)
        return token.user_id


def logout(engine, header):
    with db.transaction(engine) as session:
        token = session.get(db.Token, digest(bearer(header)))
        if token:
            session.delete(token)
