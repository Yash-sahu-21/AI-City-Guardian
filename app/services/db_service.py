"""Database service using SQLite with optional Cloud Firestore dual-sync."""

from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from werkzeug.security import check_password_hash, generate_password_hash

from app.config import BADGE_DEFINITIONS, Config, DEPARTMENT_BY_CATEGORY

_firestore_client = None


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat()


def _get_firestore():
    """Lazily initialize Cloud Firestore client if service account is configured."""
    global _firestore_client
    if _firestore_client is not None:
        return _firestore_client
    if not Config.firebase_admin_configured():
        return None
    try:
        import firebase_admin  # type: ignore
        from firebase_admin import credentials, firestore  # type: ignore

        if not firebase_admin._apps:
            cred = credentials.Certificate(Config.FIREBASE_SERVICE_ACCOUNT_PATH)
            opts = {"storageBucket": Config.FIREBASE_STORAGE_BUCKET} if Config.FIREBASE_STORAGE_BUCKET else None
            firebase_admin.initialize_app(cred, opts)
        _firestore_client = firestore.client()
        return _firestore_client
    except Exception:
        return None


def _sync_doc(collection: str, doc_id: str, payload: dict[str, Any]) -> None:
    """Mirror record to Cloud Firestore when configured (non-blocking best-effort)."""
    fs = _get_firestore()
    if fs is None:
        return
    try:
        fs.collection(collection).document(doc_id).set(payload, merge=True)
    except Exception:
        pass


def compute_badges(points: int) -> list[dict[str, Any]]:
    """Return badges unlocked for a citizen's Guardian Points."""
    return [b for b in BADGE_DEFINITIONS if points >= b["min_points"]]


class DatabaseService:
    """Thread-safe SQLite repository with Cloud Firestore mirroring."""

    def __init__(self, db_path: str | None = None) -> None:
        self.db_path = db_path or Config.DATABASE_PATH
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self.init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_db(self) -> None:
        """Create database schema and seed realistic Jabalpur/Indore data if empty."""
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('citizen', 'admin')),
                    city TEXT NOT NULL DEFAULT 'Jabalpur',
                    department TEXT DEFAULT '',
                    guardian_points INTEGER NOT NULL DEFAULT 0,
                    auth_provider TEXT NOT NULL DEFAULT 'local',
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS issues (
                    id TEXT PRIMARY KEY,
                    ticket_code TEXT UNIQUE NOT NULL,
                    reporter_id TEXT NOT NULL,
                    reporter_name TEXT NOT NULL,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL,
                    category TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    safety_risk TEXT NOT NULL DEFAULT '',
                    department TEXT NOT NULL,
                    status TEXT NOT NULL,
                    city TEXT NOT NULL,
                    ward TEXT NOT NULL DEFAULT '',
                    address TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lng REAL NOT NULL,
                    before_photo_url TEXT NOT NULL,
                    inspection_photo_url TEXT DEFAULT '',
                    after_photo_url TEXT DEFAULT '',
                    inspector_notes TEXT DEFAULT '',
                    estimated_completion_date TEXT DEFAULT '',
                    ai_verified INTEGER NOT NULL DEFAULT 1,
                    ai_confidence INTEGER NOT NULL DEFAULT 90,
                    ai_mode TEXT NOT NULL DEFAULT 'simulator',
                    ai_resolution_score INTEGER,
                    ai_resolution_verified INTEGER,
                    ai_resolution_summary TEXT DEFAULT '',
                    ai_visual_changes TEXT DEFAULT '[]',
                    upvotes_count INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    inspected_at TEXT DEFAULT '',
                    resolved_at TEXT DEFAULT '',
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (reporter_id) REFERENCES users(id)
                );

                CREATE TABLE IF NOT EXISTS issue_upvotes (
                    issue_id TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (issue_id, user_id),
                    FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
                """
            )
            count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            if count == 0:
                self._seed_demo_data(conn)

    def _seed_demo_data(self, conn: sqlite3.Connection) -> None:
        now = _utc_now()
        users = [
            {
                "id": "usr_demo_citizen",
                "name": "Aarav Sharma",
                "email": "aarav.sharma@cityguardian.in",
                "password_hash": generate_password_hash("Citizen@123"),
                "role": "citizen",
                "city": "Jabalpur",
                "department": "",
                "guardian_points": 215,
                "auth_provider": "demo",
                "is_demo": 1,
                "created_at": _iso(now - timedelta(days=30)),
            },
            {
                "id": "usr_demo_admin",
                "name": "Priya Deshmukh (IAS)",
                "email": "priya.deshmukh@municipal.gov.in",
                "password_hash": generate_password_hash("Admin@123"),
                "role": "admin",
                "city": "Jabalpur",
                "department": "Municipal Command",
                "guardian_points": 0,
                "auth_provider": "demo",
                "is_demo": 1,
                "created_at": _iso(now - timedelta(days=60)),
            },
            {
                "id": "usr_citizen_ananya",
                "name": "Ananya Verma",
                "email": "ananya.verma@cityguardian.in",
                "password_hash": generate_password_hash("Citizen@123"),
                "role": "citizen",
                "city": "Indore",
                "department": "",
                "guardian_points": 340,
                "auth_provider": "local",
                "is_demo": 0,
                "created_at": _iso(now - timedelta(days=25)),
            },
            {
                "id": "usr_citizen_rohan",
                "name": "Rohan Patel",
                "email": "rohan.patel@cityguardian.in",
                "password_hash": generate_password_hash("Citizen@123"),
                "role": "citizen",
                "city": "Indore",
                "department": "",
                "guardian_points": 165,
                "auth_provider": "local",
                "is_demo": 0,
                "created_at": _iso(now - timedelta(days=20)),
            },
            {
                "id": "usr_citizen_meera",
                "name": "Meera Tiwari",
                "email": "meera.tiwari@cityguardian.in",
                "password_hash": generate_password_hash("Citizen@123"),
                "role": "citizen",
                "city": "Jabalpur",
                "department": "",
                "guardian_points": 110,
                "auth_provider": "local",
                "is_demo": 0,
                "created_at": _iso(now - timedelta(days=14)),
            },
        ]

        for u in users:
            conn.execute(
                """
                INSERT INTO users (id, name, email, password_hash, role, city, department, guardian_points, auth_provider, is_demo, created_at)
                VALUES (:id, :name, :email, :password_hash, :role, :city, :department, :guardian_points, :auth_provider, :is_demo, :created_at)
                """,
                u,
            )

        seeded_issues = [
            {
                "id": "iss_jbp_001",
                "ticket_code": "CG-JBP-1041",
                "reporter_id": "usr_demo_citizen",
                "reporter_name": "Aarav Sharma",
                "title": "Deep Crater Pothole near Wright Town Stadium",
                "description": "Wide waterlogged pothole on the main two-lane stretch outside Wright Town Gate 2 causing heavy braking and two-wheeler skids.",
                "category": "Potholes",
                "severity": "Critical",
                "safety_risk": "High risk of nighttime two-wheeler accidents and front-axle damage.",
                "department": "Public Works",
                "status": "Resolved",
                "city": "Jabalpur",
                "ward": "Ward 14 - Wright Town",
                "address": "Wright Town Stadium Road, Near Gate 2, Jabalpur, MP",
                "lat": 23.1649,
                "lng": 79.9326,
                "before_photo_url": "/static/demo_images/pothole_before.svg",
                "inspection_photo_url": "/static/demo_images/pothole_inspect.svg",
                "after_photo_url": "/static/demo_images/pothole_after.svg",
                "inspector_notes": "Site barricaded by JMC Ward 14 engineering crew. Cold-mix asphalt fill & roller compaction scheduled.",
                "estimated_completion_date": (now - timedelta(days=2)).strftime("%Y-%m-%d"),
                "ai_verified": 1,
                "ai_confidence": 96,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": 95,
                "ai_resolution_verified": 1,
                "ai_resolution_summary": "Gemini Vision confirmed the crater is completely filled, leveled flush with the carriageway, and resurfaced.",
                "ai_visual_changes": json.dumps([
                    "Deep pothole cavity fully compacted with fresh asphalt",
                    "Standing water hazard eliminated and surface markings clear",
                ]),
                "upvotes_count": 28,
                "created_at": _iso(now - timedelta(days=5, hours=4)),
                "inspected_at": _iso(now - timedelta(days=4, hours=1)),
                "resolved_at": _iso(now - timedelta(days=2, hours=2)),
                "updated_at": _iso(now - timedelta(days=2, hours=2)),
            },
            {
                "id": "iss_ind_002",
                "ticket_code": "CG-IND-2084",
                "reporter_id": "usr_citizen_ananya",
                "reporter_name": "Ananya Verma",
                "title": "Overflowing Garbage Dump at Palasia Square",
                "description": "Municipal bin overflowing onto footpath near Old Palasia bus stop attracting stray cattle and blocking pedestrian access.",
                "category": "Garbage Dump",
                "severity": "High",
                "safety_risk": "Severe sanitation hazard, foul odor, and pedestrian spillover into active traffic.",
                "department": "Sanitation",
                "status": "Resolved",
                "city": "Indore",
                "ward": "Ward 42 - Old Palasia",
                "address": "AB Road, Palasia Square, Indore, MP",
                "lat": 22.7244,
                "lng": 75.8839,
                "before_photo_url": "/static/demo_images/garbage_before.svg",
                "inspection_photo_url": "/static/demo_images/garbage_inspect.svg",
                "after_photo_url": "/static/demo_images/garbage_after.svg",
                "inspector_notes": "IMC Swachhata team inspected spot; compactor tipper dispatched for immediate clearance and bleaching.",
                "estimated_completion_date": (now - timedelta(days=1)).strftime("%Y-%m-%d"),
                "ai_verified": 1,
                "ai_confidence": 94,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": 93,
                "ai_resolution_verified": 1,
                "ai_resolution_summary": "AI audit verified waste pile removal, sanitized pavement, and empty covered twin-bin container.",
                "ai_visual_changes": json.dumps([
                    "Roadside waste mound completely cleared",
                    "Footpath swept and disinfected around bin bay",
                ]),
                "upvotes_count": 41,
                "created_at": _iso(now - timedelta(days=3, hours=6)),
                "inspected_at": _iso(now - timedelta(days=2, hours=18)),
                "resolved_at": _iso(now - timedelta(days=1, hours=3)),
                "updated_at": _iso(now - timedelta(days=1, hours=3)),
            },
            {
                "id": "iss_jbp_003",
                "ticket_code": "CG-JBP-1049",
                "reporter_id": "usr_demo_citizen",
                "reporter_name": "Aarav Sharma",
                "title": "Uncovered Storm Manhole on Napier Town Crossing",
                "description": "Cast-iron manhole lid missing right beside school bus pickup point in Napier Town Sector B.",
                "category": "Open Manhole",
                "severity": "Critical",
                "safety_risk": "Immediate fatal fall risk for schoolchildren and evening pedestrians.",
                "department": "Public Works",
                "status": "Under Inspection",
                "city": "Jabalpur",
                "ward": "Ward 19 - Napier Town",
                "address": "Russell Chowk to Napier Town Link Road, Jabalpur, MP",
                "lat": 23.1605,
                "lng": 79.9398,
                "before_photo_url": "/static/demo_images/manhole_before.svg",
                "inspection_photo_url": "/static/demo_images/manhole_inspect.svg",
                "after_photo_url": "",
                "inspector_notes": "Emergency safety cones and reflective tape placed on site. Heavy-duty FRC cover ordered from central store.",
                "estimated_completion_date": (now + timedelta(days=1)).strftime("%Y-%m-%d"),
                "ai_verified": 1,
                "ai_confidence": 98,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": None,
                "ai_resolution_verified": None,
                "ai_resolution_summary": "",
                "ai_visual_changes": "[]",
                "upvotes_count": 37,
                "created_at": _iso(now - timedelta(hours=19)),
                "inspected_at": _iso(now - timedelta(hours=9)),
                "resolved_at": "",
                "updated_at": _iso(now - timedelta(hours=9)),
            },
            {
                "id": "iss_ind_004",
                "ticket_code": "CG-IND-2091",
                "reporter_id": "usr_citizen_rohan",
                "reporter_name": "Rohan Patel",
                "title": "High-Pressure Water Pipe Burst near Vijay Nagar Square",
                "description": "Main Narmada distribution valve leaking continuously, flooding service lane and wasting thousands of liters.",
                "category": "Water Leakage",
                "severity": "High",
                "safety_risk": "Slippery carriageway and potable water contamination/loss.",
                "department": "Water Supply",
                "status": "In Progress",
                "city": "Indore",
                "ward": "Ward 35 - Vijay Nagar",
                "address": "Vijay Nagar Square Service Road, Indore, MP",
                "lat": 22.7533,
                "lng": 75.8937,
                "before_photo_url": "/static/demo_images/water_before.svg",
                "inspection_photo_url": "/static/demo_images/water_inspect.svg",
                "after_photo_url": "",
                "inspector_notes": "Valve shut off locally; trench excavated for flange gasket replacement.",
                "estimated_completion_date": (now + timedelta(days=1)).strftime("%Y-%m-%d"),
                "ai_verified": 1,
                "ai_confidence": 92,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": None,
                "ai_resolution_verified": None,
                "ai_resolution_summary": "",
                "ai_visual_changes": "[]",
                "upvotes_count": 19,
                "created_at": _iso(now - timedelta(days=1, hours=5)),
                "inspected_at": _iso(now - timedelta(hours=16)),
                "resolved_at": "",
                "updated_at": _iso(now - timedelta(hours=6)),
            },
            {
                "id": "iss_jbp_005",
                "ticket_code": "CG-JBP-1054",
                "reporter_id": "usr_citizen_meera",
                "reporter_name": "Meera Tiwari",
                "title": "Cluster of 4 Dead Streetlights near Civil Lines",
                "description": "LED pole circuit tripped along Civil Lines park perimeter leaving a 180-meter stretch pitch dark after 6:30 PM.",
                "category": "Broken Streetlight",
                "severity": "High",
                "safety_risk": "Low nighttime visibility increasing pedestrian vulnerability and vehicle collision risk.",
                "department": "Electricity Board",
                "status": "AI Verified",
                "city": "Jabalpur",
                "ward": "Ward 11 - Civil Lines",
                "address": "Civil Lines Station Road, Near Tagore Garden, Jabalpur, MP",
                "lat": 23.1686,
                "lng": 79.9532,
                "before_photo_url": "/static/demo_images/streetlight_before.svg",
                "inspection_photo_url": "",
                "after_photo_url": "",
                "inspector_notes": "",
                "estimated_completion_date": "",
                "ai_verified": 1,
                "ai_confidence": 91,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": None,
                "ai_resolution_verified": None,
                "ai_resolution_summary": "",
                "ai_visual_changes": "[]",
                "upvotes_count": 15,
                "created_at": _iso(now - timedelta(hours=8)),
                "inspected_at": "",
                "resolved_at": "",
                "updated_at": _iso(now - timedelta(hours=8)),
            },
            {
                "id": "iss_ind_006",
                "ticket_code": "CG-IND-2097",
                "reporter_id": "usr_citizen_ananya",
                "reporter_name": "Ananya Verma",
                "title": "Malfunctioning Traffic Signal at Bhawarkua Crossing",
                "description": "Eastbound red/green signal blinking dead during peak evening rush causing gridlock near university road.",
                "category": "Traffic Hazard",
                "severity": "High",
                "safety_risk": "Intersection conflict and heavy peak-hour bottleneck.",
                "department": "Traffic Police",
                "status": "AI Verified",
                "city": "Indore",
                "ward": "Ward 54 - Bhawarkua",
                "address": "Bhawarkua Square, Khandwa Road, Indore, MP",
                "lat": 22.6926,
                "lng": 75.8676,
                "before_photo_url": "/static/demo_images/traffic_before.svg",
                "inspection_photo_url": "",
                "after_photo_url": "",
                "inspector_notes": "",
                "estimated_completion_date": "",
                "ai_verified": 1,
                "ai_confidence": 89,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": None,
                "ai_resolution_verified": None,
                "ai_resolution_summary": "",
                "ai_visual_changes": "[]",
                "upvotes_count": 22,
                "created_at": _iso(now - timedelta(hours=5)),
                "inspected_at": "",
                "resolved_at": "",
                "updated_at": _iso(now - timedelta(hours=5)),
            },
            {
                "id": "iss_jbp_007",
                "ticket_code": "CG-JBP-1058",
                "reporter_id": "usr_demo_citizen",
                "reporter_name": "Aarav Sharma",
                "title": "Clogged Stormwater Drain near Gwarighat Road",
                "description": "Plastic silt blocking roadside culvert causing ankle-deep stagnant water near residential colony entrance.",
                "category": "Drainage Blockage",
                "severity": "Medium",
                "safety_risk": "Mosquito breeding and waterlogging during showers.",
                "department": "Sanitation",
                "status": "Submitted",
                "city": "Jabalpur",
                "ward": "Ward 28 - Gwarighat",
                "address": "Gwarighat Main Road, Near Rampur Chowk, Jabalpur, MP",
                "lat": 23.1288,
                "lng": 79.9277,
                "before_photo_url": "/static/demo_images/drain_before.svg",
                "inspection_photo_url": "",
                "after_photo_url": "",
                "inspector_notes": "",
                "estimated_completion_date": "",
                "ai_verified": 1,
                "ai_confidence": 87,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": None,
                "ai_resolution_verified": None,
                "ai_resolution_summary": "",
                "ai_visual_changes": "[]",
                "upvotes_count": 9,
                "created_at": _iso(now - timedelta(hours=2)),
                "inspected_at": "",
                "resolved_at": "",
                "updated_at": _iso(now - timedelta(hours=2)),
            },
            {
                "id": "iss_ind_008",
                "ticket_code": "CG-IND-2103",
                "reporter_id": "usr_citizen_rohan",
                "reporter_name": "Rohan Patel",
                "title": "Collapsed Pedestrian Footpath Slabs near Rajwada",
                "description": "Sunken paver blocks over utility trench forcing elderly shoppers onto main carriageway.",
                "category": "Damaged Footpath",
                "severity": "Medium",
                "safety_risk": "Trip hazard for pedestrians and congestion on narrow heritage lane.",
                "department": "Public Works",
                "status": "Under Inspection",
                "city": "Indore",
                "ward": "Ward 68 - Rajwada",
                "address": "Rajwada Chowk East Arcade, Indore, MP",
                "lat": 22.7186,
                "lng": 75.8556,
                "before_photo_url": "/static/demo_images/footpath_before.svg",
                "inspection_photo_url": "/static/demo_images/footpath_inspect.svg",
                "after_photo_url": "",
                "inspector_notes": "Site inspected by Zone 3 JE; interlock paver batch and sand bed scheduled for night work.",
                "estimated_completion_date": (now + timedelta(days=2)).strftime("%Y-%m-%d"),
                "ai_verified": 1,
                "ai_confidence": 90,
                "ai_mode": "gemini-verified",
                "ai_resolution_score": None,
                "ai_resolution_verified": None,
                "ai_resolution_summary": "",
                "ai_visual_changes": "[]",
                "upvotes_count": 12,
                "created_at": _iso(now - timedelta(days=1, hours=10)),
                "inspected_at": _iso(now - timedelta(hours=14)),
                "resolved_at": "",
                "updated_at": _iso(now - timedelta(hours=14)),
            },
        ]

        for item in seeded_issues:
            conn.execute(
                """
                INSERT INTO issues (
                    id, ticket_code, reporter_id, reporter_name, title, description,
                    category, severity, safety_risk, department, status, city, ward,
                    address, lat, lng, before_photo_url, inspection_photo_url, after_photo_url,
                    inspector_notes, estimated_completion_date, ai_verified, ai_confidence, ai_mode,
                    ai_resolution_score, ai_resolution_verified, ai_resolution_summary, ai_visual_changes,
                    upvotes_count, created_at, inspected_at, resolved_at, updated_at
                ) VALUES (
                    :id, :ticket_code, :reporter_id, :reporter_name, :title, :description,
                    :category, :severity, :safety_risk, :department, :status, :city, :ward,
                    :address, :lat, :lng, :before_photo_url, :inspection_photo_url, :after_photo_url,
                    :inspector_notes, :estimated_completion_date, :ai_verified, :ai_confidence, :ai_mode,
                    :ai_resolution_score, :ai_resolution_verified, :ai_resolution_summary, :ai_visual_changes,
                    :upvotes_count, :created_at, :inspected_at, :resolved_at, :updated_at
                )
                """,
                item,
            )

        # Seed a few upvotes for demo citizen so "Me Too" state renders realistically
        conn.execute(
            "INSERT INTO issue_upvotes (issue_id, user_id, created_at) VALUES (?, ?, ?)",
            ("iss_ind_002", "usr_demo_citizen", _iso(now - timedelta(days=2))),
        )
        conn.execute(
            "INSERT INTO issue_upvotes (issue_id, user_id, created_at) VALUES (?, ?, ?)",
            ("iss_jbp_005", "usr_demo_citizen", _iso(now - timedelta(hours=4))),
        )
        conn.commit()

    def _serialize_user(self, row: sqlite3.Row | None) -> dict[str, Any] | None:
        if row is None:
            return None
        d = dict(row)
        d.pop("password_hash", None)
        d["is_demo"] = bool(d.get("is_demo"))
        d["badges"] = compute_badges(d.get("guardian_points", 0)) if d.get("role") == "citizen" else []
        return d

    def _serialize_issue(self, row: sqlite3.Row, upvoted_ids: set[str] | None = None) -> dict[str, Any]:
        d = dict(row)
        d["ai_verified"] = bool(d.get("ai_verified"))
        if d.get("ai_resolution_verified") is not None:
            d["ai_resolution_verified"] = bool(d["ai_resolution_verified"])
        try:
            d["ai_visual_changes"] = json.loads(d.get("ai_visual_changes") or "[]")
        except json.JSONDecodeError:
            d["ai_visual_changes"] = []
        d["upvoted_by_me"] = d["id"] in upvoted_ids if upvoted_ids is not None else False
        return d

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return self._serialize_user(row)

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (email.strip(),)).fetchone()
            return self._serialize_user(row)

    def verify_credentials(self, email: str, password: str, expected_role: str | None = None) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (email.strip(),)).fetchone()
            if row is None:
                return None
            if expected_role and row["role"] != expected_role:
                return None
            if not check_password_hash(row["password_hash"], password):
                return None
            return self._serialize_user(row)

    def create_user(
        self,
        name: str,
        email: str,
        password: str,
        role: str = "citizen",
        city: str = "Jabalpur",
        department: str = "",
        auth_provider: str = "local",
    ) -> dict[str, Any]:
        user_id = f"usr_{uuid.uuid4().hex[:10]}"
        now_iso = _iso(_utc_now())
        pw_hash = generate_password_hash(password)
        with self._connect() as conn:
            existing = conn.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?)", (email.strip(),)).fetchone()
            if existing:
                raise ValueError("An account with this email already exists")
            conn.execute(
                """
                INSERT INTO users (id, name, email, password_hash, role, city, department, guardian_points, auth_provider, is_demo, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (user_id, name.strip(), email.strip().lower(), pw_hash, role, city, department, 25 if role == "citizen" else 0, auth_provider, now_iso),
            )
            conn.commit()
            user = self._serialize_user(conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone())
        if user:
            _sync_doc("users", user_id, user)
        return user  # type: ignore[return-value]

    def upsert_google_user(self, name: str, email: str, role: str = "citizen", city: str = "Jabalpur") -> dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (email.strip(),)).fetchone()
            if row:
                return self._serialize_user(row)  # type: ignore[return-value]
        return self.create_user(
            name=name or email.split("@")[0].title(),
            email=email,
            password=uuid.uuid4().hex,
            role=role,
            city=city,
            auth_provider="google",
        )

    def get_demo_user(self, role: str) -> dict[str, Any] | None:
        target_id = "usr_demo_admin" if role == "admin" else "usr_demo_citizen"
        return self.get_user_by_id(target_id)

    def list_issues(self, current_user_id: str | None = None, filters: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        filters = filters or {}
        clauses = ["1=1"]
        params: list[Any] = []

        if filters.get("city") and filters["city"] != "All":
            clauses.append("LOWER(city) = LOWER(?)")
            params.append(filters["city"])
        if filters.get("category") and filters["category"] != "All":
            clauses.append("category = ?")
            params.append(filters["category"])
        if filters.get("severity") and filters["severity"] != "All":
            clauses.append("severity = ?")
            params.append(filters["severity"])
        if filters.get("status") and filters["status"] != "All":
            clauses.append("status = ?")
            params.append(filters["status"])
        if filters.get("department") and filters["department"] != "All":
            clauses.append("department = ?")
            params.append(filters["department"])
        if filters.get("reporter_id"):
            clauses.append("reporter_id = ?")
            params.append(filters["reporter_id"])
        if filters.get("search"):
            q = f"%{filters['search'].strip().lower()}%"
            clauses.append("(LOWER(title) LIKE ? OR LOWER(address) LIKE ? OR LOWER(ward) LIKE ? OR LOWER(ticket_code) LIKE ?)")
            params.extend([q, q, q, q])
        if filters.get("date_from"):
            clauses.append("created_at >= ?")
            params.append(filters["date_from"])
        if filters.get("date_to"):
            clauses.append("created_at <= ?")
            params.append(filters["date_to"] + "T23:59:59")

        sql = f"SELECT * FROM issues WHERE {' AND '.join(clauses)} ORDER BY datetime(created_at) DESC"
        with self._connect() as conn:
            upvoted_ids: set[str] = set()
            if current_user_id:
                up_rows = conn.execute("SELECT issue_id FROM issue_upvotes WHERE user_id = ?", (current_user_id,)).fetchall()
                upvoted_ids = {r["issue_id"] for r in up_rows}
            rows = conn.execute(sql, params).fetchall()
            return [self._serialize_issue(r, upvoted_ids) for r in rows]

    def get_issue(self, issue_id: str, current_user_id: str | None = None) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM issues WHERE id = ?", (issue_id,)).fetchone()
            if not row:
                return None
            upvoted_ids: set[str] = set()
            if current_user_id:
                hit = conn.execute(
                    "SELECT 1 FROM issue_upvotes WHERE issue_id = ? AND user_id = ?",
                    (issue_id, current_user_id),
                ).fetchone()
                if hit:
                    upvoted_ids.add(issue_id)
            return self._serialize_issue(row, upvoted_ids)

    def create_issue(self, data: dict[str, Any]) -> dict[str, Any]:
        issue_id = f"iss_{uuid.uuid4().hex[:10]}"
        city = data.get("city") or "Jabalpur"
        prefix = "IND" if city.lower().startswith("ind") else ("BPL" if city.lower().startswith("bho") else "JBP")
        ticket_code = f"CG-{prefix}-{uuid.uuid4().hex[:4].upper()}"
        now_iso = _iso(_utc_now())

        category = data["category"]
        department = data.get("department") or DEPARTMENT_BY_CATEGORY.get(category, "Public Works")
        status = "AI Verified" if data.get("ai_verified", True) else "Submitted"

        record = {
            "id": issue_id,
            "ticket_code": ticket_code,
            "reporter_id": data["reporter_id"],
            "reporter_name": data["reporter_name"],
            "title": data["title"],
            "description": data["description"],
            "category": category,
            "severity": data.get("severity", "Medium"),
            "safety_risk": data.get("safety_risk", ""),
            "department": department,
            "status": status,
            "city": city,
            "ward": data.get("ward", "Central Ward"),
            "address": data["address"],
            "lat": float(data["lat"]),
            "lng": float(data["lng"]),
            "before_photo_url": data["before_photo_url"],
            "inspection_photo_url": "",
            "after_photo_url": "",
            "inspector_notes": "",
            "estimated_completion_date": "",
            "ai_verified": 1 if data.get("ai_verified", True) else 0,
            "ai_confidence": int(data.get("ai_confidence", 90)),
            "ai_mode": data.get("ai_mode", "simulator"),
            "ai_resolution_score": None,
            "ai_resolution_verified": None,
            "ai_resolution_summary": "",
            "ai_visual_changes": "[]",
            "upvotes_count": 0,
            "created_at": now_iso,
            "inspected_at": "",
            "resolved_at": "",
            "updated_at": now_iso,
        }

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO issues (
                    id, ticket_code, reporter_id, reporter_name, title, description,
                    category, severity, safety_risk, department, status, city, ward,
                    address, lat, lng, before_photo_url, inspection_photo_url, after_photo_url,
                    inspector_notes, estimated_completion_date, ai_verified, ai_confidence, ai_mode,
                    ai_resolution_score, ai_resolution_verified, ai_resolution_summary, ai_visual_changes,
                    upvotes_count, created_at, inspected_at, resolved_at, updated_at
                ) VALUES (
                    :id, :ticket_code, :reporter_id, :reporter_name, :title, :description,
                    :category, :severity, :safety_risk, :department, :status, :city, :ward,
                    :address, :lat, :lng, :before_photo_url, :inspection_photo_url, :after_photo_url,
                    :inspector_notes, :estimated_completion_date, :ai_verified, :ai_confidence, :ai_mode,
                    :ai_resolution_score, :ai_resolution_verified, :ai_resolution_summary, :ai_visual_changes,
                    :upvotes_count, :created_at, :inspected_at, :resolved_at, :updated_at
                )
                """,
                record,
            )
            # Award Guardian Points for AI-verified civic submission
            conn.execute(
                "UPDATE users SET guardian_points = guardian_points + 25 WHERE id = ? AND role = 'citizen'",
                (data["reporter_id"],),
            )
            conn.commit()
            created = self.get_issue(issue_id, data["reporter_id"])
        if created:
            _sync_doc("issues", issue_id, created)
        return created  # type: ignore[return-value]

    def toggle_upvote(self, issue_id: str, user_id: str) -> dict[str, Any] | None:
        now_iso = _iso(_utc_now())
        with self._connect() as conn:
            issue_row = conn.execute("SELECT * FROM issues WHERE id = ?", (issue_id,)).fetchone()
            if not issue_row:
                return None

            existing = conn.execute(
                "SELECT 1 FROM issue_upvotes WHERE issue_id = ? AND user_id = ?",
                (issue_id, user_id),
            ).fetchone()
            if existing:
                conn.execute("DELETE FROM issue_upvotes WHERE issue_id = ? AND user_id = ?", (issue_id, user_id))
                conn.execute("UPDATE issues SET upvotes_count = MAX(0, upvotes_count - 1), updated_at = ? WHERE id = ?", (now_iso, issue_id))
                if issue_row["reporter_id"] != user_id:
                    conn.execute(
                        "UPDATE users SET guardian_points = MAX(0, guardian_points - 5) WHERE id = ? AND role = 'citizen'",
                        (issue_row["reporter_id"],),
                    )
            else:
                conn.execute(
                    "INSERT INTO issue_upvotes (issue_id, user_id, created_at) VALUES (?, ?, ?)",
                    (issue_id, user_id, now_iso),
                )
                conn.execute("UPDATE issues SET upvotes_count = upvotes_count + 1, updated_at = ? WHERE id = ?", (now_iso, issue_id))
                if issue_row["reporter_id"] != user_id:
                    conn.execute(
                        "UPDATE users SET guardian_points = guardian_points + 5 WHERE id = ? AND role = 'citizen'",
                        (issue_row["reporter_id"],),
                    )
            conn.commit()
        updated = self.get_issue(issue_id, user_id)
        if updated:
            _sync_doc("issues", issue_id, updated)
        return updated

    def update_issue_inspection(
        self,
        issue_id: str,
        inspection_photo_url: str,
        inspector_notes: str,
        estimated_completion_date: str,
        department: str | None = None,
    ) -> dict[str, Any] | None:
        now_iso = _iso(_utc_now())
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM issues WHERE id = ?", (issue_id,)).fetchone()
            if not row:
                return None
            dept = department or row["department"]
            conn.execute(
                """
                UPDATE issues
                SET status = 'Under Inspection',
                    inspection_photo_url = ?,
                    inspector_notes = ?,
                    estimated_completion_date = ?,
                    department = ?,
                    inspected_at = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (inspection_photo_url, inspector_notes.strip(), estimated_completion_date.strip(), dept, now_iso, now_iso, issue_id),
            )
            conn.commit()
        updated = self.get_issue(issue_id)
        if updated:
            _sync_doc("issues", issue_id, updated)
        return updated

    def update_issue_in_progress(self, issue_id: str, inspector_notes: str = "", department: str | None = None) -> dict[str, Any] | None:
        now_iso = _iso(_utc_now())
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM issues WHERE id = ?", (issue_id,)).fetchone()
            if not row:
                return None
            if not row["inspection_photo_url"]:
                raise ValueError("Stage 1 Inspection Photo is required before marking In Progress")
            notes = inspector_notes.strip() or row["inspector_notes"]
            dept = department or row["department"]
            conn.execute(
                """
                UPDATE issues
                SET status = 'In Progress',
                    inspector_notes = ?,
                    department = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (notes, dept, now_iso, issue_id),
            )
            conn.commit()
        updated = self.get_issue(issue_id)
        if updated:
            _sync_doc("issues", issue_id, updated)
        return updated

    def update_issue_resolved(
        self,
        issue_id: str,
        after_photo_url: str,
        audit_result: dict[str, Any],
        resolution_notes: str = "",
    ) -> dict[str, Any] | None:
        now_iso = _iso(_utc_now())
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM issues WHERE id = ?", (issue_id,)).fetchone()
            if not row:
                return None
            if not row["inspection_photo_url"]:
                raise ValueError("Stage 1 Inspection must be completed with an Inspection Photo before marking Resolved")

            combined_notes = row["inspector_notes"]
            if resolution_notes.strip():
                combined_notes = f"{combined_notes} | Completion Note: {resolution_notes.strip()}".strip(" |")

            conn.execute(
                """
                UPDATE issues
                SET status = 'Resolved',
                    after_photo_url = ?,
                    inspector_notes = ?,
                    ai_resolution_score = ?,
                    ai_resolution_verified = ?,
                    ai_resolution_summary = ?,
                    ai_visual_changes = ?,
                    resolved_at = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    after_photo_url,
                    combined_notes,
                    int(audit_result.get("confidence_score", 90)),
                    1 if audit_result.get("resolved_verified", True) else 0,
                    audit_result.get("audit_summary", ""),
                    json.dumps(audit_result.get("visual_changes") or []),
                    now_iso,
                    now_iso,
                    issue_id,
                ),
            )
            # Bonus Guardian Points to citizen reporter upon verified fix
            if row["status"] != "Resolved":
                conn.execute(
                    "UPDATE users SET guardian_points = guardian_points + 15 WHERE id = ? AND role = 'citizen'",
                    (row["reporter_id"],),
                )
            conn.commit()
        updated = self.get_issue(issue_id)
        if updated:
            _sync_doc("issues", issue_id, updated)
        return updated

    def reassign_department(self, issue_id: str, department: str) -> dict[str, Any] | None:
        now_iso = _iso(_utc_now())
        with self._connect() as conn:
            row = conn.execute("SELECT id FROM issues WHERE id = ?", (issue_id,)).fetchone()
            if not row:
                return None
            conn.execute("UPDATE issues SET department = ?, updated_at = ? WHERE id = ?", (department, now_iso, issue_id))
            conn.commit()
        updated = self.get_issue(issue_id)
        if updated:
            _sync_doc("issues", issue_id, updated)
        return updated

    def get_leaderboard(self, limit: int = 10) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT u.id, u.name, u.city, u.guardian_points,
                       COUNT(i.id) AS reports_count,
                       SUM(CASE WHEN i.status = 'Resolved' THEN 1 ELSE 0 END) AS resolved_count
                FROM users u
                LEFT JOIN issues i ON u.id = i.reporter_id
                WHERE u.role = 'citizen'
                GROUP BY u.id
                ORDER BY u.guardian_points DESC, reports_count DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
            board = []
            for idx, r in enumerate(rows, start=1):
                entry = dict(r)
                entry["rank"] = idx
                entry["resolved_count"] = entry["resolved_count"] or 0
                entry["badges"] = compute_badges(entry["guardian_points"])
                board.append(entry)
            return board

    def get_admin_analytics(self, filters: dict[str, Any] | None = None) -> dict[str, Any]:
        issues = self.list_issues(filters=filters)
        total = len(issues)
        pending_inspections = sum(1 for i in issues if i["status"] in {"Submitted", "AI Verified"})
        in_progress_count = sum(1 for i in issues if i["status"] in {"Under Inspection", "In Progress"})
        resolved_issues = [i for i in issues if i["status"] == "Resolved"]
        resolved_count = len(resolved_issues)

        resolution_hours = []
        for item in resolved_issues:
            if item.get("created_at") and item.get("resolved_at"):
                try:
                    c_dt = datetime.fromisoformat(item["created_at"])
                    r_dt = datetime.fromisoformat(item["resolved_at"])
                    diff_hrs = max(1.0, (r_dt - c_dt).total_seconds() / 3600.0)
                    resolution_hours.append(diff_hrs)
                except ValueError:
                    pass

        avg_resolution_hours = round(sum(resolution_hours) / len(resolution_hours), 1) if resolution_hours else 0.0

        by_category: dict[str, int] = {}
        by_department: dict[str, int] = {}
        by_severity: dict[str, int] = {"Critical": 0, "High": 0, "Medium": 0, "Low": 0}
        by_city: dict[str, int] = {}

        for item in issues:
            by_category[item["category"]] = by_category.get(item["category"], 0) + 1
            by_department[item["department"]] = by_department.get(item["department"], 0) + 1
            by_severity[item["severity"]] = by_severity.get(item["severity"], 0) + 1
            by_city[item["city"]] = by_city.get(item["city"], 0) + 1

        return {
            "total_reports": total,
            "pending_inspections": pending_inspections,
            "active_work": in_progress_count,
            "resolved_issues": resolved_count,
            "avg_resolution_hours": avg_resolution_hours,
            "resolution_rate_pct": round((resolved_count / total) * 100, 1) if total else 0.0,
            "by_category": by_category,
            "by_department": by_department,
            "by_severity": by_severity,
            "by_city": by_city,
        }
