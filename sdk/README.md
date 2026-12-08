# skai.avatar Premier SDKs

Embed **skai.avatar Premier** (avatars, 8-language voice cloning, Context Vaults, and `$10/mo` Full Context Enhancement) into any web app, SaaS product, AI agent, or automation pipeline.

## JavaScript / TypeScript (Browser, Node 18+, Edge)

```js
import { SkaiAvatarClient } from "./skai-avatar-sdk.js";

const client = new SkaiAvatarClient({
  baseUrl: "https://skai-avatar-premier.drskapps.workers.dev",
});

// 1. Authenticate (or pass an existing JWT token)
await client.login({ email: "creator@example.com", password: "your-password" });

// 2. Sync a $10/mo Premier license key if needed
// await client.activateLicense("SKAI-PREMIER-XXXX-XXXX-XXXX");

// 3. Create or select a Context Vault (Persona + Audience + Glossary + Memory)
const { contexts } = await client.listContexts();

// 4. Enhance rough bullet points into a full-context spoken script (Premier)
const { enhanced_script } = await client.enhanceWithContext({
  draft: "Announcing automated onboarding videos inside our CRM.",
  contextId: contexts[0]?.id,
  language: "en",
});

// 5. Generate lip-synced avatar video
const { video } = await client.generateVideo({
  title: "CRM Onboarding Welcome",
  scriptText: enhanced_script,
  avatarId: 1,
  contextId: contexts[0]?.id,
});
console.log(video);
```

## Python (Backends, AI Agents, Automations)

```python
from skai_avatar_client import SkaiAvatarClient

client = SkaiAvatarClient(base_url="https://skai-avatar-premier.drskapps.workers.dev")
client.login("creator@example.com", "your-password")

contexts = client.list_contexts()["contexts"]
enhanced = client.enhance_with_context(
    draft="Weekly sprint summary for engineering leadership.",
    context_id=contexts[0]["id"],
    language="en",
)
video = client.generate_video(
    title="Engineering Weekly Brief",
    script_text=enhanced["enhanced_script"],
    avatar_id=1,
    context_id=contexts[0]["id"],
)
print(video)
```
