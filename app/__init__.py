"""Flask application factory for AI City Guardian."""

from __future__ import annotations

from pathlib import Path

from flask import Flask, jsonify, render_template, send_from_directory

from app.config import Config
from app.routes.admin import admin_bp
from app.routes.auth import auth_bp
from app.routes.issues import issues_bp
from app.services.db_service import DatabaseService


def create_app(test_config: dict | None = None) -> Flask:
    """Create and configure the AI City Guardian Flask application."""
    app = Flask(
        __name__,
        template_folder="templates",
        static_folder="static",
    )
    app.config.from_object(Config)
    if test_config:
        app.config.update(test_config)

    # Ensure upload directory exists
    Path(app.config["UPLOAD_FOLDER"]).mkdir(parents=True, exist_ok=True)

    # Attach database service (supports override in tests)
    app.db = DatabaseService(db_path=app.config["DATABASE_PATH"])  # type: ignore[attr-defined]

    # Register API blueprints
    app.register_blueprint(auth_bp)
    app.register_blueprint(issues_bp)
    app.register_blueprint(admin_bp)

    @app.after_request
    def add_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        return response

    @app.route("/")
    def index():
        return render_template("index.html")

    @app.route("/manifest.json")
    def pwa_manifest():
        return send_from_directory(
            app.static_folder,
            "manifest.json",
            mimetype="application/manifest+json",
        )

    @app.route("/sw.js")
    def service_worker():
        resp = send_from_directory(
            app.static_folder,
            "sw.js",
            mimetype="application/javascript",
        )
        resp.headers["Service-Worker-Allowed"] = "/"
        resp.headers["Cache-Control"] = "no-cache"
        return resp

    @app.route("/offline.html")
    def offline_page():
        return send_from_directory(app.static_folder, "offline.html")

    @app.route("/uploads/<path:filename>")
    def uploaded_file(filename: str):
        return send_from_directory(app.config["UPLOAD_FOLDER"], filename)

    @app.route("/api/health")
    def health():
        return jsonify({"status": "ok", "service": "ai-city-guardian"})

    return app
