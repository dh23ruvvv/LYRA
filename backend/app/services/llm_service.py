import json
import asyncio
from typing import Optional
from google import genai
from pydantic import TypeAdapter

from ..config import settings
from ..models import SpokenReplyResponse, CorrectionFeedbackResponse
from ..prompts import SYSTEM_PROMPT, TOPIC_PROMPTS

FALLBACK_MODELS = [
    None,  # placeholder — will be replaced by settings.gemini_model at runtime
    "gemini-2.5-flash",
    "gemini-2.0-flash",
]

class LLMService:
    def __init__(self):
        self.client = genai.Client(api_key=settings.gemini_api_key)

    def _build_contents(self, user_text: str, history: list[dict]) -> list[dict]:
        contents = []
        windowed_history = history[-settings.max_history_turns:] if settings.max_history_turns > 0 else history
        for msg in windowed_history:
            role = "user" if msg["role"] == "user" else "model"
            contents.append({"role": role, "parts": [{"text": msg["content"]}]})

        contents.append({"role": "user", "parts": [{"text": user_text}]})
        return contents

    async def _execute_with_fallbacks(self, contents: list[dict], system_instruction: str, schema: type) -> Optional[str]:
        models_to_try = [settings.gemini_model] + [m for m in FALLBACK_MODELS if m and m != settings.gemini_model]

        for model_name in models_to_try:
            for attempt in range(3):  # 3 attempts per model
                try:
                    response = await asyncio.wait_for(
                        self.client.aio.models.generate_content(
                            model=model_name,
                            contents=contents,
                            config={
                                "system_instruction": system_instruction,
                                "response_mime_type": "application/json",
                                "response_schema": schema,
                            }
                        ),
                        timeout=30.0  # 30 second timeout
                    )
                    return response.text
                except asyncio.TimeoutError:
                    print(f"[LLM] Timeout on {model_name} (attempt {attempt + 1}/3)")
                    if attempt < 2:
                        delay = 2 ** (attempt + 1)  # 2s, 4s
                        await asyncio.sleep(delay)
                        continue
                    else:
                        break  # Try next model
                except Exception as e:
                    error_str = str(e)
                    if "503" in error_str or "429" in error_str or "UNAVAILABLE" in error_str or "overloaded" in error_str.lower():
                        print(f"[LLM] {model_name} overloaded (attempt {attempt + 1}/3): {error_str[:100]}")
                        if attempt < 2:
                            delay = 2 ** (attempt + 1)  # 2s, 4s
                            await asyncio.sleep(delay)
                            continue
                        else:
                            break  # Try next model
                    else:
                        print(f"[LLM] {model_name} error: {error_str[:200]}")
                        raise e
        raise RuntimeError("All LLM models failed or returned unavailable.")

    async def generate_spoken_reply(self, user_text: str, history: list[dict], topic: str) -> str:
        system_instruction = SYSTEM_PROMPT + "\n\nTopic Context: " + TOPIC_PROMPTS.get(topic, "")
        system_instruction += "\n\nTASK: Return ONLY the `spoken_reply` field."
        contents = self._build_contents(user_text, history)

        res_text = await self._execute_with_fallbacks(contents, system_instruction, SpokenReplyResponse)
        return res_text

    async def generate_correction_feedback(self, user_text: str, history: list[dict], topic: str) -> str:
        system_instruction = SYSTEM_PROMPT + "\n\nTopic Context: " + TOPIC_PROMPTS.get(topic, "")
        system_instruction += "\n\nTASK: Return ONLY the `correction_feedback` and `encouragement` fields."
        contents = self._build_contents(user_text, history)

        res_text = await self._execute_with_fallbacks(contents, system_instruction, CorrectionFeedbackResponse)
        return res_text
