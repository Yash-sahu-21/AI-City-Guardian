"""Comprehensive test suite for AI City Guardian API, RBAC, AI triage, 2-stage workflow & PWA."""

from __future__ import annotations

import io
import tempfile
import unittest
from pathlib import Path

from app import create_app


class CityGuardianTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        tmp_path = Path(self.tmpdir.name)
        self.app = create_app(
            {
                "TESTING": True,
                "SECRET_KEY": "test-secret-key",
                "DATABASE_PATH": str(tmp_path / "test.db"),
                "UPLOAD_FOLDER": str(tmp_path / "uploads"),
            }
        )
        self.client = self.app.test_client()

    def tearDown(self) -> None:
        self.tmpdir.cleanup()

    def _demo_token(self, role: str) -> str:
        res = self.client.post("/api/auth/demo", json={"role": role})
        self.assertEqual(res.status_code, 200)
        return res.get_json()["token"]

    def test_pwa_and_health_endpoints(self) -> None:
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/api/health").get_json()["status"], "ok")
        manifest_res = self.client.get("/manifest.json")
        self.assertEqual(manifest_res.status_code, 200)
        self.assertIn("AI City Guardian", manifest_res.get_data(as_text=True))
        sw_res = self.client.get("/sw.js")
        self.assertEqual(sw_res.status_code, 200)
        self.assertEqual(self.client.get("/offline.html").status_code, 200)

    def test_demo_logins_and_seeded_cities(self) -> None:
        cit_res = self.client.post("/api/auth/demo", json={"role": "citizen"})
        self.assertEqual(cit_res.status_code, 200)
        self.assertEqual(cit_res.get_json()["user"]["role"], "citizen")

        adm_res = self.client.post("/api/auth/demo", json={"role": "admin"})
        self.assertEqual(adm_res.status_code, 200)
        self.assertEqual(adm_res.get_json()["user"]["role"], "admin")

        issues_res = self.client.get("/api/issues")
        issues = issues_res.get_json()["issues"]
        cities = {i["city"] for i in issues}
        self.assertIn("Jabalpur", cities)
        self.assertIn("Indore", cities)

    def test_register_and_role_access_control(self) -> None:
        reg = self.client.post(
            "/api/auth/register",
            json={
                "name": "Kabir Joshi",
                "email": "kabir@example.in",
                "password": "Password123",
                "city": "Indore",
            },
        )
        self.assertEqual(reg.status_code, 201)
        token = reg.get_json()["token"]

        # Citizen cannot access admin analytics
        forbidden = self.client.get("/api/admin/analytics", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(forbidden.status_code, 403)

    def test_ai_triage_and_spam_filter(self) -> None:
        token = self._demo_token("citizen")
        fake_bytes = b"FAKEJPEGHEADER" * 40

        # Valid civic issue image
        triage_ok = self.client.post(
            "/api/issues/triage",
            headers={"Authorization": f"Bearer {token}"},
            data={
                "photo": (io.BytesIO(fake_bytes), "pothole_road.jpg"),
                "hint": "Deep pothole near Wright Town",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(triage_ok.status_code, 200)
        t_data = triage_ok.get_json()["triage"]
        self.assertTrue(t_data["is_valid_civic_issue"])
        self.assertEqual(t_data["category"], "Potholes")

        # Selfie / spam image blocked on submission
        spam_create = self.client.post(
            "/api/issues",
            headers={"Authorization": f"Bearer {token}"},
            data={
                "photo": (io.BytesIO(fake_bytes), "my_selfie.jpg"),
                "title": "Test selfie",
                "description": "Selfie portrait",
                "category": "Potholes",
                "city": "Jabalpur",
                "address": "Civil Lines, Jabalpur",
                "lat": "23.1686",
                "lng": "79.9532",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(spam_create.status_code, 422)

    def test_mandatory_two_stage_workflow_and_audit(self) -> None:
        cit_token = self._demo_token("citizen")
        adm_token = self._demo_token("admin")

        before_bytes = b"BEFORE_POTHOLE_IMAGE_DATA" * 20
        inspect_bytes = b"INSPECT_SITE_CONE_IMAGE_DATA" * 20
        after_bytes = b"AFTER_FIXED_ASPHALT_IMAGE_DATA" * 20

        # 1. Citizen creates issue
        create_res = self.client.post(
            "/api/issues",
            headers={"Authorization": f"Bearer {cit_token}"},
            data={
                "photo": (io.BytesIO(before_bytes), "pothole_street.jpg"),
                "title": "Large Pothole on Civic Centre Road",
                "description": "Hazardous asphalt crater near Civic Centre signal.",
                "category": "Potholes",
                "city": "Jabalpur",
                "address": "Civic Centre, Jabalpur, MP",
                "lat": "23.1695",
                "lng": "79.9362",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(create_res.status_code, 201)
        issue_id = create_res.get_json()["issue"]["id"]

        # 2. Cannot skip Stage 1 and resolve directly
        skip_res = self.client.post(
            f"/api/admin/issues/{issue_id}/resolve",
            headers={"Authorization": f"Bearer {adm_token}"},
            data={"photo": (io.BytesIO(after_bytes), "after.jpg")},
            content_type="multipart/form-data",
        )
        self.assertEqual(skip_res.status_code, 400)

        # 3. Stage 1 fails without photo
        no_photo_inspect = self.client.post(
            f"/api/admin/issues/{issue_id}/inspect",
            headers={"Authorization": f"Bearer {adm_token}"},
            data={
                "inspector_notes": "Visited site",
                "estimated_completion_date": "2026-12-10",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(no_photo_inspect.status_code, 400)

        # 4. Stage 1 succeeds with inspection photo, notes, and ETA
        ok_inspect = self.client.post(
            f"/api/admin/issues/{issue_id}/inspect",
            headers={"Authorization": f"Bearer {adm_token}"},
            data={
                "photo": (io.BytesIO(inspect_bytes), "inspect.jpg"),
                "inspector_notes": "Site barricaded; patching crew assigned.",
                "estimated_completion_date": "2026-12-10",
                "department": "Public Works",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(ok_inspect.status_code, 200)
        self.assertEqual(ok_inspect.get_json()["issue"]["status"], "Under Inspection")

        # 5. Mark In Progress
        prog_res = self.client.post(
            f"/api/admin/issues/{issue_id}/progress",
            headers={"Authorization": f"Bearer {adm_token}"},
            json={"inspector_notes": "Hot-mix roller operating"},
        )
        self.assertEqual(prog_res.status_code, 200)
        self.assertEqual(prog_res.get_json()["issue"]["status"], "In Progress")

        # 6. Stage 2 Resolve with Completion Photo + Gemini Before/After Audit
        resolve_res = self.client.post(
            f"/api/admin/issues/{issue_id}/resolve",
            headers={"Authorization": f"Bearer {adm_token}"},
            data={
                "photo": (io.BytesIO(after_bytes), "fixed_road.jpg"),
                "resolution_notes": "Asphalt filled and compacted.",
            },
            content_type="multipart/form-data",
        )
        self.assertEqual(resolve_res.status_code, 200)
        payload = resolve_res.get_json()
        self.assertEqual(payload["issue"]["status"], "Resolved")
        self.assertTrue(payload["audit"]["resolved_verified"])
        self.assertGreaterEqual(payload["audit"]["confidence_score"], 80)

    def test_upvote_leaderboard_and_csv_export(self) -> None:
        cit_token = self._demo_token("citizen")
        adm_token = self._demo_token("admin")

        up_res = self.client.post(
            "/api/issues/iss_jbp_005/upvote",
            headers={"Authorization": f"Bearer {cit_token}"},
        )
        self.assertEqual(up_res.status_code, 200)

        board = self.client.get("/api/leaderboard").get_json()["leaderboard"]
        self.assertGreaterEqual(len(board), 3)

        csv_res = self.client.get("/api/admin/export/csv", headers={"Authorization": f"Bearer {adm_token}"})
        self.assertEqual(csv_res.status_code, 200)
        self.assertIn("Ticket Code", csv_res.get_data(as_text=True))


if __name__ == "__main__":
    unittest.main()
