"""
skai.avatar Premier Python Client SDK (Zero External Dependencies)
=================================================================
Embed AI avatars, Context Vaults, and $10/mo Full Context Enhancement into
Python backends, LangChain/Agent pipelines, FastAPI/Flask apps, and automations.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any, Dict, Optional

DEFAULT_BASE_URL = "https://skai-avatar-premier.drskapps.workers.dev"


class SkaiAvatarError(RuntimeError):
    def __init__(self, message: str, status: int = 0, payload: Optional[Dict[str, Any]] = None):
        super().__init__(message)
        self.status = status
        self.payload = payload or {}


class SkaiAvatarClient:
    """Lightweight client for skai.avatar Premier Cloud & Self-Hosted APIs."""

    def __init__(self, base_url: str = DEFAULT_BASE_URL, token: str = "") -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    def _request(self, path: str, method: str = "GET", body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        headers: Dict[str, str] = {}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"

        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8")
            payload = json.loads(raw) if raw.startswith("{") else {"msg": raw}
            raise SkaiAvatarError(payload.get("msg", f"HTTP {exc.code}"), status=exc.code, payload=payload) from exc

    def health(self) -> Dict[str, Any]:
        return self._request("/api/health")

    def plans(self) -> Dict[str, Any]:
        return self._request("/api/plans")

    def guest_login(self) -> Dict[str, Any]:
        res = self._request("/api/auth/guest", method="POST")
        self.token = res["token"]
        return res

    def register(self, name: str, email: str, password: str) -> Dict[str, Any]:
        res = self._request("/api/auth/register", method="POST", body={"name": name, "email": email, "password": password})
        self.token = res["token"]
        return res

    def login(self, email: str, password: str) -> Dict[str, Any]:
        res = self._request("/api/auth/login", method="POST", body={"email": email, "password": password})
        self.token = res["token"]
        return res

    def me(self) -> Dict[str, Any]:
        return self._request("/api/auth/me")

    def activate_license(self, license_key: str) -> Dict[str, Any]:
        return self._request("/api/billing/activate-license", method="POST", body={"license_key": license_key})

    def list_contexts(self) -> Dict[str, Any]:
        return self._request("/api/contexts")

    def create_context_vault(self, **vault: Any) -> Dict[str, Any]:
        return self._request("/api/contexts", method="POST", body=vault)

    def enhance_with_context(
        self,
        draft: str,
        context_id: Optional[int] = None,
        language: str = "en",
        style: str = "executive",
    ) -> Dict[str, Any]:
        return self._request(
            "/api/context/enhance",
            method="POST",
            body={"draft": draft, "context_id": context_id, "language": language, "style": style},
        )

    def list_avatars(self) -> Dict[str, Any]:
        return self._request("/api/avatars")

    def generate_video(
        self,
        title: str,
        script_text: str,
        avatar_id: int = 1,
        context_id: Optional[int] = None,
        language: str = "en",
    ) -> Dict[str, Any]:
        return self._request(
            "/api/videos",
            method="POST",
            body={
                "title": title,
                "script_text": script_text,
                "avatar_id": avatar_id,
                "context_id": context_id,
                "language": language,
            },
        )

    def list_videos(self) -> Dict[str, Any]:
        return self._request("/api/videos")
