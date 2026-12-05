"""Municipal Admin routes: analytics, mandatory 2-stage photo workflow, AI audit, CSV export."""

from __future__ import annotations

import csv
import io

from flask import Blueprint, Response, current_app, jsonify, request

from app.config import ALL_DEPARTMENTS
from app.routes import require_admin
from app.services.ai_service import audit_before_after
from app.services.storage_service import read_local_image_bytes, save_image

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")


def _extract_filters() -> dict:
    return {
        "city": request.args.get("city"),
        "category": request.args.get("category"),
        "severity": request.args.get("severity"),
        "status": request.args.get("status"),
        "department": request.args.get("department"),
        "search": request.args.get("search"),
        "date_from": request.args.get("date_from"),
        "date_to": request.args.get("date_to"),
    }


@admin_bp.route("/analytics", methods=["GET"])
@require_admin
def analytics():
    stats = current_app.db.get_admin_analytics(filters=_extract_filters())
    return jsonify({"analytics": stats})


@admin_bp.route("/issues/<issue_id>/inspect", methods=["POST"])
@require_admin
def stage1_inspection(issue_id: str):
    """
    Stage 1 Mandatory Inspection Update:
    Requires an on-site Inspection Photo, inspector notes, and estimated completion date.
    """
    issue = current_app.db.get_issue(issue_id)
    if not issue:
        return jsonify({"error": "Issue not found"}), 404

    if request.content_type and "multipart/form-data" in request.content_type:
        form = request.form
        file_obj = request.files.get("photo")
        b64_data = form.get("photo_base64", "")
    else:
        form = request.get_json(silent=True) or {}
        file_obj = None
        b64_data = form.get("photo_base64", "")

    inspector_notes = (form.get("inspector_notes") or "").strip()
    eta = (form.get("estimated_completion_date") or "").strip()
    department = (form.get("department") or "").strip() or None

    if department and department not in ALL_DEPARTMENTS:
        return jsonify({"error": "Invalid municipal department"}), 400
    if not inspector_notes:
        return jsonify({"error": "Inspector notes are mandatory for Stage 1 inspection"}), 400
    if not eta:
        return jsonify({"error": "Estimated completion date is mandatory for Stage 1 inspection"}), 400

    try:
        inspect_url, _, _, _ = save_image(file_storage=file_obj, base64_data=b64_data, prefix="inspect")
    except ValueError:
        return (
            jsonify({"error": "Stage 1 requires uploading an on-site Inspection Photo before moving to Under Inspection"}),
            400,
        )

    updated = current_app.db.update_issue_inspection(
        issue_id=issue_id,
        inspection_photo_url=inspect_url,
        inspector_notes=inspector_notes,
        estimated_completion_date=eta,
        department=department,
    )
    return jsonify({"issue": updated})


@admin_bp.route("/issues/<issue_id>/progress", methods=["POST"])
@require_admin
def mark_in_progress(issue_id: str):
    """Move an inspected issue to In Progress."""
    data = request.get_json(silent=True) or {}
    notes = (data.get("inspector_notes") or "").strip()
    department = (data.get("department") or "").strip() or None
    try:
        updated = current_app.db.update_issue_in_progress(issue_id, inspector_notes=notes, department=department)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    if not updated:
        return jsonify({"error": "Issue not found"}), 404
    return jsonify({"issue": updated})


@admin_bp.route("/issues/<issue_id>/resolve", methods=["POST"])
@require_admin
def stage2_resolve(issue_id: str):
    """
    Stage 2 Mandatory Completion Proof + Gemini Before-vs-After Resolution Audit:
    Requires Stage 1 Inspection Photo + new Post-Resolution Completion Photo.
    """
    issue = current_app.db.get_issue(issue_id)
    if not issue:
        return jsonify({"error": "Issue not found"}), 404

    if not issue.get("inspection_photo_url"):
        return (
            jsonify(
                {
                    "error": (
                        "Two-stage verification enforced: Stage 1 (Under Inspection with Inspection Photo) "
                        "must be completed before marking an issue Resolved."
                    )
                }
            ),
            400,
        )

    if request.content_type and "multipart/form-data" in request.content_type:
        form = request.form
        file_obj = request.files.get("photo")
        b64_data = form.get("photo_base64", "")
    else:
        form = request.get_json(silent=True) or {}
        file_obj = None
        b64_data = form.get("photo_base64", "")

    resolution_notes = (form.get("resolution_notes") or "").strip()

    try:
        after_url, after_bytes, after_mime, _ = save_image(
            file_storage=file_obj,
            base64_data=b64_data,
            prefix="after",
        )
    except ValueError:
        return jsonify({"error": "Stage 2 requires uploading a Post-Resolution Completion Photo to mark Resolved"}), 400

    before_bytes, before_mime = read_local_image_bytes(issue["before_photo_url"])
    audit = audit_before_after(
        before_bytes=before_bytes,
        before_mime=before_mime,
        after_bytes=after_bytes,
        after_mime=after_mime,
        category=issue["category"],
        description=issue["description"],
    )

    try:
        updated = current_app.db.update_issue_resolved(
            issue_id=issue_id,
            after_photo_url=after_url,
            audit_result=audit,
            resolution_notes=resolution_notes,
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    return jsonify({"issue": updated, "audit": audit})


@admin_bp.route("/issues/<issue_id>/department", methods=["PATCH"])
@require_admin
def assign_department(issue_id: str):
    data = request.get_json(silent=True) or {}
    department = (data.get("department") or "").strip()
    if department not in ALL_DEPARTMENTS:
        return jsonify({"error": "Invalid municipal department"}), 400
    updated = current_app.db.reassign_department(issue_id, department)
    if not updated:
        return jsonify({"error": "Issue not found"}), 404
    return jsonify({"issue": updated})


@admin_bp.route("/export/csv", methods=["GET"])
@require_admin
def export_csv():
    """Export filtered civic reports as downloadable CSV for monthly municipal review."""
    issues = current_app.db.list_issues(filters=_extract_filters())

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Ticket Code",
            "Title",
            "Category",
            "Severity",
            "Department",
            "Status",
            "City",
            "Ward",
            "Address",
            "Latitude",
            "Longitude",
            "Reporter",
            "Upvotes",
            "AI Confidence (%)",
            "AI Resolution Score (%)",
            "Estimated Completion",
            "Created At",
            "Inspected At",
            "Resolved At",
        ]
    )
    for row in issues:
        writer.writerow(
            [
                row["ticket_code"],
                row["title"],
                row["category"],
                row["severity"],
                row["department"],
                row["status"],
                row["city"],
                row["ward"],
                row["address"],
                row["lat"],
                row["lng"],
                row["reporter_name"],
                row["upvotes_count"],
                row["ai_confidence"],
                row["ai_resolution_score"] if row["ai_resolution_score"] is not None else "",
                row["estimated_completion_date"],
                row["created_at"],
                row["inspected_at"],
                row["resolved_at"],
            ]
        )

    csv_bytes = output.getvalue()
    return Response(
        csv_bytes,
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=ai-city-guardian-monthly-report.csv"},
    )
