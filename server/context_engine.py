"""Full Context Engine for $10/month Premier subscribers."""

from __future__ import annotations

import json
import urllib.request
from .config import OPENAI_API_KEY, GEMINI_API_KEY


LANGUAGE_LABELS = {
    "en": "English",
    "zh": "Chinese (Mandarin)",
    "ja": "Japanese",
    "ko": "Korean",
    "fr": "French",
    "de": "German",
    "es": "Spanish",
    "ar": "Arabic",
}


def _try_llm_enhance(prompt: str) -> str | None:
    """Optionally call OpenAI or Gemini if an API key is configured on the server."""
    if OPENAI_API_KEY:
        try:
            body = json.dumps({
                "model": "gpt-4o-mini",
                "messages": [
                    {"role": "system", "content": "You are an expert AI avatar video scriptwriter. Output only the polished spoken script."},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.6,
            }).encode("utf-8")
            req = urllib.request.Request(
                "https://api.openai.com/v1/chat/completions",
                data=body,
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {OPENAI_API_KEY}"},
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data["choices"][0]["message"]["content"].strip()
        except Exception:
            pass

    if GEMINI_API_KEY:
        try:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={GEMINI_API_KEY}"
            body = json.dumps({
                "contents": [{"parts": [{"text": prompt}]}],
            }).encode("utf-8")
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data["candidates"][0]["content"]["parts"][0]["text"].strip()
        except Exception:
            pass

    return None


def enhance_script_with_context(
    draft: str,
    context_vault: dict | None = None,
    language: str = "en",
    style: str = "executive",
) -> dict:
    """
    Transform a short or raw draft into a full-context, lip-sync-ready spoken script
    using the subscriber's Context Vault (persona, audience, tone, glossary, memory).
    """
    draft = (draft or "").strip()
    ctx = context_vault or {}
    persona = (ctx.get("persona") or "Premier AI Presenter").strip()
    audience = (ctx.get("audience") or "Global public audience").strip()
    tone = (ctx.get("tone") or "Confident, warm, and clear").strip()
    system_prompt = (ctx.get("system_prompt") or "").strip()
    glossary = (ctx.get("glossary") or "").strip()
    memory_notes = (ctx.get("memory_notes") or "").strip()
    lang_name = LANGUAGE_LABELS.get(language, language)

    llm_prompt = (
        f"Rewrite and expand the following draft into a natural, high-retention spoken avatar video script in {lang_name}.\n"
        f"Presenter Persona: {persona}\n"
        f"Target Audience: {audience}\n"
        f"Tone & Style: {tone} ({style})\n"
        f"Brand / System Context: {system_prompt}\n"
        f"Key Glossary Terms: {glossary}\n"
        f"Session Memory Notes: {memory_notes}\n\n"
        f"Draft:\n{draft}"
    )

    llm_output = _try_llm_enhance(llm_prompt)
    if llm_output:
        return {
            "enhanced_script": llm_output,
            "engine": "llm-cloud",
            "applied_context": {
                "persona": persona,
                "audience": audience,
                "tone": tone,
                "language": lang_name,
            },
        }

    # Deterministic, intelligent full-context synthesis when no external LLM key is set
    sentences = [s.strip() for s in draft.replace("\n", " ").split(".") if s.strip()]
    core_message = ". ".join(sentences) + ("." if sentences else draft)

    if language == "zh":
        opening = f"大家好，我是{persona}。今天特别为{audience}带来一段深度分享。"
        context_bridge = f"结合我们一贯坚持的核心脉络：{system_prompt} " if system_prompt else ""
        glossary_line = f"核心关键词包括：{glossary}。" if glossary else ""
        memory_line = f"延续上一期的背景：{memory_notes}。" if memory_notes else ""
        closing = "如果您觉得这段内容有启发，欢迎立即体验完整版功能，我们下期继续深入。"
        enhanced = "\n\n".join(filter(None, [opening, context_bridge + memory_line, core_message, glossary_line, closing]))
    else:
        opening = (
            f"Welcome — I'm speaking to you today as {persona}, tailored specifically for {audience}."
        )
        context_bridge = f"Building on our core context: {system_prompt.rstrip('.')}. " if system_prompt else ""
        memory_line = f"Continuing from earlier sessions ({memory_notes.rstrip('.')}), here is what matters most right now:" if memory_notes else ""
        body = f"{context_bridge}{memory_line}\n\n{core_message}".strip()
        glossary_line = f"Key focus areas to remember: {glossary}." if glossary else ""
        closing = (
            "Thanks for watching — let's put these insights into action right away."
            if style != "product_launch"
            else "Ready to experience the full workflow? Jump into the studio now and launch your next creation."
        )
        enhanced = "\n\n".join(filter(None, [opening, body, glossary_line, closing]))

    return {
        "enhanced_script": enhanced,
        "engine": "skai-context-engine-v2",
        "applied_context": {
            "persona": persona,
            "audience": audience,
            "tone": tone,
            "language": lang_name,
            "used_memory": bool(memory_notes),
            "used_glossary": bool(glossary),
        },
    }
