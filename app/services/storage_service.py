"""Storage service supporting Firebase Storage with seamless local disk fallback."""

from __future__ import annotations

import base64
import mimetypes
import uuid
from pathlib import Path
from typing import Tuple

from werkzeug.datastructures import FileStorage

from app.config import BASE_DIR, Config

ALLOWED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}

_firebase_bucket = None


def _get_firebase_bucket():
    """Lazily initialize Firebase Storage bucket if configured."""
    global _firebase_bucket
    if _firebase_bucket is not None:
        return _firebase_bucket
    if not Config.firebase_admin_configured() or not Config.FIREBASE_STORAGE_BUCKET:
        return None
    try:
        import firebase_admin  # type: ignore
        from firebase_admin import credentials, storage  # type: ignore

        if not firebase_admin._apps:
            cred = credentials.Certificate(Config.FIREBASE_SERVICE_ACCOUNT_PATH)
            firebase_admin.initialize_app(cred, {"storageBucket": Config.FIREBASE_STORAGE_BUCKET})
        _firebase_bucket = storage.bucket()
        return _firebase_bucket
    except Exception:
        return None


def _guess_extension(filename: str, mime_type: str) -> str:
    ext = Path(filename).suffix.lower() if filename else ""
    if ext in ALLOWED_EXTENSIONS:
        return ext
    guessed = mimetypes.guess_extension(mime_type or "") or ".jpg"
    if guessed == ".jpe":
        guessed = ".jpg"
    return guessed if guessed in ALLOWED_EXTENSIONS else ".jpg"


def decode_base64_image(data_url: str) -> Tuple[bytes, str]:
    """Decode a data:image/...;base64,... string into raw bytes and mime type."""
    if "," in data_url and data_url.startswith("data:"):
        header, b64_data = data_url.split(",", 1)
        mime_type = header.split(";")[0].replace("data:", "").strip() or "image/jpeg"
        return base64.b64decode(b64_data), mime_type
    return base64.b64decode(data_url), "image/jpeg"


def save_image(
    file_storage: FileStorage | None = None,
    base64_data: str | None = None,
    prefix: str = "civic",
) -> Tuple[str, bytes, str, str]:
    """
    Save an uploaded image to Firebase Storage (if configured) and local uploads/ cache.
    Returns: (public_url, image_bytes, mime_type, filename)
    """
    upload_dir = Path(Config.UPLOAD_FOLDER)
    upload_dir.mkdir(parents=True, exist_ok=True)

    if file_storage is not None and file_storage.filename:
        raw_bytes = file_storage.read()
        mime_type = file_storage.mimetype or "image/jpeg"
        ext = _guess_extension(file_storage.filename, mime_type)
    elif base64_data:
        raw_bytes, mime_type = decode_base64_image(base64_data)
        ext = _guess_extension(f"capture{'.png' if 'png' in mime_type else '.jpg'}", mime_type)
    else:
        raise ValueError("No image file or base64 image payload provided")

    if not raw_bytes:
        raise ValueError("Uploaded image file is empty")

    unique_name = f"{prefix}_{uuid.uuid4().hex[:12]}{ext}"
    local_path = upload_dir / unique_name
    local_path.write_bytes(raw_bytes)

    bucket = _get_firebase_bucket()
    if bucket is not None:
        try:
            blob = bucket.blob(f"issues/{unique_name}")
            blob.upload_from_string(raw_bytes, content_type=mime_type)
            blob.make_public()
            return blob.public_url, raw_bytes, mime_type, unique_name
        except Exception:
            pass

    return f"/uploads/{unique_name}", raw_bytes, mime_type, unique_name


def read_local_image_bytes(image_url: str) -> Tuple[bytes, str]:
    """Read image bytes from /uploads/ or /static/demo_images/ for Before-vs-After AI audit."""
    if not image_url:
        return b"", "image/jpeg"

    clean_path = image_url.split("?")[0]
    if clean_path.startswith("/uploads/"):
        rel = clean_path.replace("/uploads/", "", 1)
        candidate = Path(Config.UPLOAD_FOLDER) / rel
    elif clean_path.startswith("/static/"):
        rel = clean_path.replace("/static/", "", 1)
        candidate = BASE_DIR / "app" / "static" / rel
    else:
        return b"", "image/jpeg"

    if candidate.exists() and candidate.is_file():
        mime_type, _ = mimetypes.guess_type(str(candidate))
        return candidate.read_bytes(), mime_type or "image/jpeg"
    return b"", "image/jpeg"
