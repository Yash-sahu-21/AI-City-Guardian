"""Citizen & Public Issue routes: AI triage, submission, feed, upvotes, leaderboard."""

from __future__ import annotations

from flask import Blueprint, current_app, jsonify, request

from app.config import (
    ALL_DEPARTMENTS,
    CITY_PRESETS,
    Config,
    ISSUE_CATEGORIES,
    SEVERITY_LEVELS,
    STATUS_PIPELINE,
)
from app.routes import get_current_user, require_auth
from app.services.ai_service import analyze_civic_issue
from app.services.storage_service import decode_base64_image, save_image

issues_bp = Blueprint("issues", __name__, url_prefix="/api")


@issues_bp.route("/config/public", methods=["GET"])
def public_config():
    """Expose non-secret frontend configuration and active integrations."""
    return jsonify(
        {
            "app_name": "AI City Guardian",
            "google_maps_api_key": Config.GOOGLE_MAPS_API_KEY,
            "maps_mode": "google-maps" if Config.maps_configured() else "interactive-demo-map",
            "ai_mode": "gemini-live" if Config.gemini_configured() else "smart-triage-simulator",
            "gemini_model": Config.GEMINI_MODEL,
            "storage_mode": "firebase" if Config.firebase_admin_configured() else "local-sqlite",
            "firebase_enabled": Config.firebase_client_configured(),
            "firebase_config": Config.FIREBASE_CLIENT_CONFIG if Config.firebase_client_configured() else None,
            "categories": ISSUE_CATEGORIES,
            "severities": SEVERITY_LEVELS,
            "statuses": STATUS_PIPELINE,
            "departments": ALL_DEPARTMENTS,
            "city_presets": CITY_PRESETS,
        }
    )


@issues_bp.route("/issues", methods=["GET"])
def list_issues():
    user = get_current_user()
    filters = {
        "city": request.args.get("city"),
        "category": request.args.get("category"),
        "severity": request.args.get("severity"),
        "status": request.args.get("status"),
        "department": request.args.get("department"),
        "search": request.args.get("search"),
        "date_from": request.args.get("date_from"),
        "date_to": request.args.get("date_to"),
    }
    if request.args.get("mine") == "true" and user:
        filters["reporter_id"] = user["id"]

    items = current_app.db.list_issues(current_user_id=user["id"] if user else None, filters=filters)
    return jsonify({"issues": items, "count": len(items)})


@issues_bp.route("/issues/<issue_id>", methods=["GET"])
def get_issue(issue_id: str):
    user = get_current_user()
    issue = current_app.db.get_issue(issue_id, current_user_id=user["id"] if user else None)
    if not issue:
        return jsonify({"error": "Issue not found"}), 404
    return jsonify({"issue": issue})


@issues_bp.route("/issues/triage", methods=["POST"])
@require_auth
def triage_photo():
    """Run Gemini 2.5 Flash multimodal triage on uploaded photo before submission."""
    file_obj = request.files.get("photo")
    user_hint = (request.form.get("hint") or "").strip()
    filename = ""
    mime_type = "image/jpeg"
    image_bytes = b""

    if file_obj and file_obj.filename:
        image_bytes = file_obj.read()
        filename = file_obj.filename
        mime_type = file_obj.mimetype or "image/jpeg"
    else:
        payload = request.get_json(silent=True) or {}
        b64 = payload.get("photo_base64") or ""
        user_hint = (payload.get("hint") or user_hint).strip()
        filename = payload.get("filename") or "camera_capture.jpg"
        if b64:
            try:
                image_bytes, mime_type = decode_base64_image(b64)
            except Exception:
                return jsonify({"error": "Invalid base64 image payload"}), 400

    if not image_bytes:
        return jsonify({"error": "Please upload or capture a photo for AI triage"}), 400

    result = analyze_civic_issue(
        image_bytes=image_bytes,
        mime_type=mime_type,
        filename=filename,
        user_hint=user_hint,
    )
    return jsonify({"triage": result})


@issues_bp.route("/issues", methods=["POST"])
@require_auth
def create_issue():
    """Submit a new civic issue after photo upload & Gemini AI verification."""
    user = get_current_user()
    assert user is not None

    if request.content_type and "multipart/form-data" in request.content_type:
        form = request.form
        file_obj = request.files.get("photo")
        b64_data = form.get("photo_base64", "")
    else:
        form = request.get_json(silent=True) or {}
        file_obj = None
        b64_data = form.get("photo_base64", "")

    title = (form.get("title") or "").strip()
    description = (form.get("description") or "").strip()
    category = (form.get("category") or "").strip()
    address = (form.get("address") or "").strip()
    city = (form.get("city") or user.get("city") or "Jabalpur").strip()
    ward = (form.get("ward") or "Central Ward").strip()

    try:
        lat = float(form.get("lat"))
        lng = float(form.get("lng"))
    except (TypeError, ValueError):
        return jsonify({"error": "Valid latitude and longitude coordinates are required"}), 400

    if not address:
        return jsonify({"error": "Please pin a location or enter an address"}), 400

    try:
        photo_url, raw_bytes, mime_type, saved_name = save_image(
            file_storage=file_obj,
            base64_data=b64_data,
            prefix="before",
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    triage = analyze_civic_issue(
        image_bytes=raw_bytes,
        mime_type=mime_type,
        filename=(file_obj.filename if file_obj and file_obj.filename else saved_name),
        user_hint=f"{category} {title} {description}",
    )

    if not triage["is_valid_civic_issue"]:
        return (
            jsonify(
                {
                    "error": triage["rejection_reason"] or "Photo did not pass AI civic verification filter.",
                    "triage": triage,
                }
            ),
            422,
        )

    final_category = category if category in ISSUE_CATEGORIES else triage["category"]
    final_title = title or triage["title"]
    final_desc = description or triage["description"]
    final_severity = form.get("severity") if form.get("severity") in SEVERITY_LEVELS else triage["severity"]

    issue = current_app.db.create_issue(
        {
            "reporter_id": user["id"],
            "reporter_name": user["name"],
            "title": final_title,
            "description": final_desc,
            "category": final_category,
            "severity": final_severity,
            "safety_risk": triage["safety_risk"],
            "department": triage["department"],
            "city": city,
            "ward": ward,
            "address": address,
            "lat": lat,
            "lng": lng,
            "before_photo_url": photo_url,
            "ai_verified": True,
            "ai_confidence": triage["confidence"],
            "ai_mode": triage["ai_mode"],
        }
    )

    updated_user = current_app.db.get_user_by_id(user["id"])
    return jsonify({"issue": issue, "triage": triage, "user": updated_user}), 201


@issues_bp.route("/issues/<issue_id>/upvote", methods=["POST"])
@require_auth
def toggle_upvote(issue_id: str):
    user = get_current_user()
    assert user is not None
    updated = current_app.db.toggle_upvote(issue_id, user["id"])
    if not updated:
        return jsonify({"error": "Issue not found"}), 404
    return jsonify({"issue": updated})


@issues_bp.route("/leaderboard", methods=["GET"])
def leaderboard():
    board = current_app.db.get_leaderboard(limit=12)
    return jsonify({"leaderboard": board})
