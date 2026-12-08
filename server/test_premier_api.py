"""Automated verification tests for skai-avatar Premier Web & $10/mo Subscription API."""

import os
import tempfile
import unittest
from pathlib import Path

# Use an isolated temporary database for tests
_TMP_DIR = tempfile.mkdtemp(prefix="skai_test_")
os.environ["SKAI_DATA_DIR"] = _TMP_DIR
os.environ["SKAI_DB_PATH"] = str(Path(_TMP_DIR) / "test_premier.db")

from server.app import app  # noqa: E402
from server.db import init_db  # noqa: E402


class PremierWebAndBillingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        cls.client = app.test_client()

    def _auth_headers(self, token):
        return {"Authorization": f"Bearer {token}"}

    def test_01_public_pages_and_plans(self):
        for route in ("/", "/studio", "/style.css", "/studio.css", "/app.js", "/studio.js"):
            with self.client.get(route) as resp:
                self.assertEqual(resp.status_code, 200, f"Expected 200 for {route}")

        plans = self.client.get("/api/plans").get_json()
        self.assertEqual(plans["premier_price_usd"], 10)
        self.assertEqual(len(plans["plans"]), 2)
        self.assertEqual(plans["plans"][0]["max_context_chars"], 300)
        self.assertEqual(plans["plans"][1]["max_context_chars"], 15000)

        health = self.client.get("/api/health").get_json()
        self.assertEqual(health["status"], "ok")

    def test_02_free_tier_limits_and_premier_upgrade_unlocks_full_context(self):
        # Register a new public user
        reg = self.client.post(
            "/api/auth/register",
            json={"name": "Test Creator", "email": "creator@example.com", "password": "password123"},
        )
        self.assertEqual(reg.status_code, 200)
        reg_data = reg.get_json()
        token = reg_data["token"]
        self.assertEqual(reg_data["user"]["plan"], "free")
        self.assertEqual(reg_data["user"]["entitlements"]["max_context_chars"], 300)

        # Free user blocked above 300 chars
        long_script = "A" * 350
        blocked_video = self.client.post(
            "/api/videos",
            headers=self._auth_headers(token),
            json={"title": "Too Long", "script_text": long_script, "avatar_id": 1},
        )
        self.assertEqual(blocked_video.status_code, 403)
        self.assertTrue(blocked_video.get_json()["upgrade_required"])

        # Free user blocked on AI Full Context Enhancer
        blocked_enhance = self.client.post(
            "/api/context/enhance",
            headers=self._auth_headers(token),
            json={"draft": "Launch our AI avatar app.", "language": "en"},
        )
        self.assertEqual(blocked_enhance.status_code, 403)
        self.assertTrue(blocked_enhance.get_json()["upgrade_required"])

        # Subscribe to $10/month Premier Full Context
        sub = self.client.post(
            "/api/billing/subscribe-premier",
            headers=self._auth_headers(token),
            json={"card_last4": "4242"},
        )
        self.assertEqual(sub.status_code, 200)
        sub_user = sub.get_json()["user"]
        self.assertEqual(sub_user["plan"], "premier")
        self.assertTrue(sub_user["license_key"].startswith("SKAI-PREMIER-"))
        self.assertEqual(sub_user["entitlements"]["max_context_chars"], 15000)

        # Premier user can enhance script with Full Context Vault
        contexts = self.client.get("/api/contexts", headers=self._auth_headers(token)).get_json()["contexts"]
        self.assertGreaterEqual(len(contexts), 1)
        enhanced = self.client.post(
            "/api/context/enhance",
            headers=self._auth_headers(token),
            json={"draft": "Announcing skai-avatar Premier across web and Mac.", "context_id": contexts[0]["id"], "language": "en"},
        )
        self.assertEqual(enhanced.status_code, 200)
        enhanced_text = enhanced.get_json()["enhanced_script"]
        self.assertGreater(len(enhanced_text), 100)

        # Premier user can submit >300 char full-context video at 1080p HD with zero watermark
        ok_video = self.client.post(
            "/api/videos",
            headers=self._auth_headers(token),
            json={"title": "Premier Keynote", "script_text": long_script, "avatar_id": 1, "context_id": contexts[0]["id"]},
        )
        self.assertEqual(ok_video.status_code, 200)
        vid = ok_video.get_json()["video"]
        self.assertEqual(vid["quality"], "1080p HD")
        self.assertEqual(vid["watermarked"], 0)

        # License key sync works on a Desktop/Guest session
        guest = self.client.post("/api/auth/guest").get_json()
        sync = self.client.post(
            "/api/billing/activate-license",
            headers=self._auth_headers(guest["token"]),
            json={"license_key": sub_user["license_key"]},
        )
        self.assertEqual(sync.status_code, 200)
        self.assertEqual(sync.get_json()["user"]["plan"], "premier")

        # Cancel reverts to free
        cancel = self.client.post("/api/billing/cancel", headers=self._auth_headers(token))
        self.assertEqual(cancel.status_code, 200)
        self.assertEqual(cancel.get_json()["user"]["plan"], "free")

    def test_03_avatar_and_context_vault_quotas(self):
        reg = self.client.post(
            "/api/auth/register",
            json={"name": "Quota Tester", "email": "quota@example.com", "password": "password123"},
        ).get_json()
        token = reg["token"]

        # Free tier already has 1 seeded default Context Vault; creating a 2nd should require Premier
        ctx_block = self.client.post(
            "/api/contexts",
            headers=self._auth_headers(token),
            json={"title": "Second Vault", "persona": "Tester"},
        )
        self.assertEqual(ctx_block.status_code, 403)
        self.assertTrue(ctx_block.get_json()["upgrade_required"])

        # Free tier allows up to 2 custom avatars; 3rd requires Premier
        for idx in (1, 2):
            av_ok = self.client.post(
                "/api/avatars",
                headers=self._auth_headers(token),
                json={"name": f"Custom {idx}", "voice_lang": "en"},
            )
            self.assertEqual(av_ok.status_code, 200)

        av_block = self.client.post(
            "/api/avatars",
            headers=self._auth_headers(token),
            json={"name": "Custom 3", "voice_lang": "en"},
        )
        self.assertEqual(av_block.status_code, 403)
        self.assertTrue(av_block.get_json()["upgrade_required"])

        # Upgrade to $10/mo Premier -> both succeed
        self.client.post(
            "/api/billing/subscribe-premier",
            headers=self._auth_headers(token),
            json={"card_last4": "4242"},
        )
        ctx_ok = self.client.post(
            "/api/contexts",
            headers=self._auth_headers(token),
            json={"title": "Second Vault", "persona": "Premier Presenter"},
        )
        self.assertEqual(ctx_ok.status_code, 200)
        av_ok3 = self.client.post(
            "/api/avatars",
            headers=self._auth_headers(token),
            json={"name": "Custom 3", "voice_lang": "en"},
        )
        self.assertEqual(av_ok3.status_code, 200)


if __name__ == "__main__":
    unittest.main()
