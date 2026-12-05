"""Authentication routes: Citizen/Admin login, registration, Google Sign-In, and one-click demos."""

from __future__ import annotations

from flask import Blueprint, current_app, jsonify, request

from app.config import Config
from app.routes import create_access_token, get_current_user, require_auth

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


def _verify_firebase_id_token(id_token: str) -> dict | None:
    """Verify Firebase Auth ID token if firebase-admin is configured."""
    if not Config.firebase_admin_configured() or not id_token:
        return None
    try:
        import firebase_admin  # type: ignore
        from firebase_admin import auth as fb_auth, credentials  # type: ignore

        if not firebase_admin._apps:
            cred = credentials.Certificate(Config.FIREBASE_SERVICE_ACCOUNT_PATH)
            firebase_admin.initialize_app(cred)
        return fb_auth.verify_id_token(id_token)
    except Exception:
        return None


@auth_bp.route("/register", methods=["POST"])
def register():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip()
    password = data.get("password") or ""
    role = (data.get("role") or "citizen").strip().lower()
    city = (data.get("city") or "Jabalpur").strip() or "Jabalpur"
    department = (data.get("department") or "").strip()

    if role not in {"citizen", "admin"}:
        return jsonify({"error": "Invalid role"}), 400
    if not name or not email or len(password) < 6:
        return jsonify({"error": "Name, valid email, and password (min 6 chars) are required"}), 400

    try:
        user = current_app.db.create_user(
            name=name,
            email=email,
            password=password,
            role=role,
            city=city,
            department=department if role == "admin" else "",
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 409

    token = create_access_token(user)
    return jsonify({"token": token, "user": user}), 201


@auth_bp.route("/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip()
    password = data.get("password") or ""
    expected_role = (data.get("role") or "").strip().lower() or None

    if not email or not password:
        return jsonify({"error": "Email and password are required"}), 400

    user = current_app.db.verify_credentials(email, password, expected_role=expected_role)
    if not user:
        return jsonify({"error": "Invalid credentials or wrong portal role"}), 401

    token = create_access_token(user)
    return jsonify({"token": token, "user": user})


@auth_bp.route("/google", methods=["POST"])
def google_sign_in():
    """Handle Google Sign-In via Firebase ID token or instant local OAuth preview."""
    data = request.get_json(silent=True) or {}
    id_token = (data.get("id_token") or "").strip()
    role = (data.get("role") or "citizen").strip().lower()
    city = (data.get("city") or "Jabalpur").strip()

    if role not in {"citizen", "admin"}:
        role = "citizen"

    verified = _verify_firebase_id_token(id_token)
    if verified:
        email = verified.get("email") or ""
        name = verified.get("name") or email.split("@")[0]
    else:
        email = (data.get("email") or "").strip()
        name = (data.get("name") or "").strip()
        if not email:
            return jsonify({"error": "Google account email is required when Firebase Admin is not configured"}), 400

    user = current_app.db.upsert_google_user(name=name, email=email, role=role, city=city)
    token = create_access_token(user)
    return jsonify({"token": token, "user": user})


@auth_bp.route("/demo", methods=["POST"])
def demo_login():
    """One-Click Demo Citizen or Demo Admin Login bypassing credentials."""
    data = request.get_json(silent=True) or {}
    role = (data.get("role") or "citizen").strip().lower()
    if role not in {"citizen", "admin"}:
        return jsonify({"error": "Demo role must be 'citizen' or 'admin'"}), 400

    user = current_app.db.get_demo_user(role)
    if not user:
        return jsonify({"error": "Demo user not seeded"}), 404

    token = create_access_token(user)
    return jsonify({"token": token, "user": user, "demo": True})


@auth_bp.route("/me", methods=["GET"])
@require_auth
def me():
    user = get_current_user()
    return jsonify({"user": user})
