"""Authentication helpers and route decorators."""

from __future__ import annotations

from functools import wraps
from typing import Any, Callable

from flask import current_app, g, jsonify, request
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer


def _serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(current_app.config["SECRET_KEY"], salt="ai-city-guardian-auth")


def create_access_token(user: dict[str, Any]) -> str:
    """Create a signed session token valid for 7 days."""
    return _serializer().dumps({"uid": user["id"], "role": user["role"], "email": user["email"]})


def decode_access_token(token: str) -> dict[str, Any] | None:
    """Verify and decode a signed session token."""
    try:
        return _serializer().loads(token, max_age=7 * 24 * 3600)
    except (BadSignature, SignatureExpired):
        return None


def get_current_user() -> dict[str, Any] | None:
    """Resolve authenticated user from Authorization Bearer header or query param."""
    if hasattr(g, "current_user") and g.current_user is not None:
        return g.current_user

    auth_header = request.headers.get("Authorization", "")
    token = ""
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
    elif request.args.get("token"):
        token = request.args.get("token", "").strip()

    if not token:
        return None

    payload = decode_access_token(token)
    if not payload:
        return None

    user = current_app.db.get_user_by_id(payload["uid"])
    g.current_user = user
    return user


def require_auth(fn: Callable[..., Any]) -> Callable[..., Any]:
    """Ensure request has a valid authenticated user."""

    @wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        return fn(*args, **kwargs)

    return wrapper


def require_admin(fn: Callable[..., Any]) -> Callable[..., Any]:
    """Ensure request has an authenticated Municipal Admin user."""

    @wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        if user.get("role") != "admin":
            return jsonify({"error": "Municipal Admin role required"}), 403
        return fn(*args, **kwargs)

    return wrapper
