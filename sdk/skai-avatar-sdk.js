/**
 * skai.avatar Premier JavaScript / TypeScript-friendly SDK (Zero Dependencies)
 * Works in Browser, Node.js 18+, and Cloudflare Workers / Edge runtimes.
 *
 * Default live endpoint: https://skai-avatar-premier.drskapps.workers.dev
 */

export const DEFAULT_BASE_URL = "https://skai-avatar-premier.drskapps.workers.dev";

export class SkaiAvatarClient {
  constructor({ baseUrl = DEFAULT_BASE_URL, token = "" } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.token = token;
  }

  async _request(path, { method = "GET", body, headers = {} } = {}) {
    const reqHeaders = { ...headers };
    if (this.token) reqHeaders.Authorization = `Bearer ${this.token}`;
    let payload = body;
    if (body && !(body instanceof FormData) && typeof body !== "string") {
      reqHeaders["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: reqHeaders,
      body: payload,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.msg || `HTTP ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  /** Inspect service health and AI subsystem availability. */
  health() {
    return this._request("/api/health");
  }

  /** List Public Starter ($0) and Premier Full Context ($10/mo) plans. */
  plans() {
    return this._request("/api/plans");
  }

  /** Start an instant public guest session for tryouts. */
  async guestLogin() {
    const data = await this._request("/api/auth/guest", { method: "POST" });
    this.token = data.token;
    return data;
  }

  /** Register a persistent user account. */
  async register({ name, email, password }) {
    const data = await this._request("/api/auth/register", {
      method: "POST",
      body: { name, email, password },
    });
    this.token = data.token;
    return data;
  }

  /** Sign in to an existing account. */
  async login({ email, password }) {
    const data = await this._request("/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
    this.token = data.token;
    return data;
  }

  /** Fetch current user profile, plan, and character limits. */
  me() {
    return this._request("/api/auth/me");
  }

  /** Activate a Premier Full Context license key (SKAI-PREMIER-...). */
  activateLicense(licenseKey) {
    return this._request("/api/billing/activate-license", {
      method: "POST",
      body: { license_key: licenseKey },
    });
  }

  /** List all Context Vaults for the authenticated account. */
  listContexts() {
    return this._request("/api/contexts");
  }

  /** Create a reusable Persona/Brand Context Vault. */
  createContextVault(vault) {
    return this._request("/api/contexts", { method: "POST", body: vault });
  }

  /** Premier ($10/mo): Enhance a rough draft using a Context Vault. */
  enhanceWithContext({ draft, contextId, language = "en", style = "executive" }) {
    return this._request("/api/context/enhance", {
      method: "POST",
      body: { draft, context_id: contextId, language, style },
    });
  }

  /** List preset and custom avatars. */
  listAvatars() {
    return this._request("/api/avatars");
  }

  /** Submit an avatar video synthesis job. */
  generateVideo({ title, scriptText, avatarId = 1, contextId = null, language = "en" }) {
    return this._request("/api/videos", {
      method: "POST",
      body: {
        title,
        script_text: scriptText,
        avatar_id: avatarId,
        context_id: contextId,
        language,
      },
    });
  }

  /** List rendered videos for the authenticated user. */
  listVideos() {
    return this._request("/api/videos");
  }
}

export default SkaiAvatarClient;
