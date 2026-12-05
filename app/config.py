"""Application configuration and environment loader for AI City Guardian."""

from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_env_file(env_path: Path) -> None:
    """Load key=value pairs from .env without requiring external dependencies."""
    try:
        from dotenv import load_dotenv  # type: ignore

        load_dotenv(env_path)
        return
    except ImportError:
        pass

    if not env_path.exists():
        return

    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_load_env_file(BASE_DIR / ".env")


ISSUE_CATEGORIES = [
    "Potholes",
    "Garbage Dump",
    "Broken Streetlight",
    "Water Leakage",
    "Open Manhole",
    "Traffic Hazard",
    "Drainage Blockage",
    "Damaged Footpath",
]

SEVERITY_LEVELS = ["Low", "Medium", "High", "Critical"]

STATUS_PIPELINE = [
    "Submitted",
    "AI Verified",
    "Under Inspection",
    "In Progress",
    "Resolved",
]

DEPARTMENT_BY_CATEGORY = {
    "Potholes": "Public Works",
    "Damaged Footpath": "Public Works",
    "Open Manhole": "Public Works",
    "Garbage Dump": "Sanitation",
    "Drainage Blockage": "Sanitation",
    "Broken Streetlight": "Electricity Board",
    "Water Leakage": "Water Supply",
    "Traffic Hazard": "Traffic Police",
}

ALL_DEPARTMENTS = [
    "Public Works",
    "Sanitation",
    "Electricity Board",
    "Water Supply",
    "Traffic Police",
]

BADGE_DEFINITIONS = [
    {"name": "First Spark", "min_points": 25, "icon": "spark", "description": "Submitted first AI-verified civic report"},
    {"name": "Neighborhood Watch", "min_points": 75, "icon": "shield", "description": "Earned 75+ Guardian Points"},
    {"name": "Street Sentinel", "min_points": 150, "icon": "radar", "description": "Earned 150+ Guardian Points"},
    {"name": "City Hero", "min_points": 300, "icon": "award", "description": "Earned 300+ Guardian Points"},
    {"name": "Guardian Legend", "min_points": 500, "icon": "crown", "description": "Top civic champion with 500+ points"},
]

CITY_PRESETS = {
    "Jabalpur": {"lat": 23.1815, "lng": 79.9864, "state": "Madhya Pradesh"},
    "Indore": {"lat": 22.7196, "lng": 75.8577, "state": "Madhya Pradesh"},
    "Bhopal": {"lat": 23.2599, "lng": 77.4126, "state": "Madhya Pradesh"},
}


class Config:
    """Central runtime configuration."""

    PORT = int(os.environ.get("PORT", "5000"))
    HOST = os.environ.get("HOST", "0.0.0.0")
    DEBUG = os.environ.get("FLASK_DEBUG", "true").lower() in {"1", "true", "yes"}
    SECRET_KEY = os.environ.get("SECRET_KEY") or secrets.token_hex(32)

    _db_env = os.environ.get("DATABASE_PATH", "./data/city_guardian.db")
    DATABASE_PATH = str((BASE_DIR / _db_env).resolve()) if not Path(_db_env).is_absolute() else _db_env

    _upload_env = os.environ.get("UPLOAD_FOLDER", "./uploads")
    UPLOAD_FOLDER = str((BASE_DIR / _upload_env).resolve()) if not Path(_upload_env).is_absolute() else _upload_env
    MAX_CONTENT_LENGTH = 16 * 1024 * 1024  # 16 MB

    GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
    GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

    GOOGLE_MAPS_API_KEY = os.environ.get("GOOGLE_MAPS_API_KEY", "").strip()

    FIREBASE_SERVICE_ACCOUNT_PATH = os.environ.get("FIREBASE_SERVICE_ACCOUNT_PATH", "").strip()
    FIREBASE_STORAGE_BUCKET = os.environ.get("FIREBASE_STORAGE_BUCKET", "").strip()
    FIREBASE_CLIENT_CONFIG = {
        "apiKey": os.environ.get("FIREBASE_API_KEY", "").strip(),
        "authDomain": os.environ.get("FIREBASE_AUTH_DOMAIN", "").strip(),
        "projectId": os.environ.get("FIREBASE_PROJECT_ID", "").strip(),
        "storageBucket": os.environ.get("FIREBASE_STORAGE_BUCKET", "").strip(),
        "messagingSenderId": os.environ.get("FIREBASE_MESSAGING_SENDER_ID", "").strip(),
        "appId": os.environ.get("FIREBASE_APP_ID", "").strip(),
    }

    @classmethod
    def gemini_configured(cls) -> bool:
        return bool(cls.GEMINI_API_KEY)

    @classmethod
    def maps_configured(cls) -> bool:
        return bool(cls.GOOGLE_MAPS_API_KEY)

    @classmethod
    def firebase_admin_configured(cls) -> bool:
        return bool(cls.FIREBASE_SERVICE_ACCOUNT_PATH and Path(cls.FIREBASE_SERVICE_ACCOUNT_PATH).exists())

    @classmethod
    def firebase_client_configured(cls) -> bool:
        return bool(cls.FIREBASE_CLIENT_CONFIG.get("apiKey") and cls.FIREBASE_CLIENT_CONFIG.get("projectId"))
