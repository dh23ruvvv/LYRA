import json
import base64
import asyncio
import websockets
from websockets.exceptions import ConnectionClosed

from ..config import settings

class TTSService:
    """
    Handles streaming text to ElevenLabs and receiving audio chunks.
    Opens a fresh WebSocket connection per utterance to avoid stale connection issues.
    Features retry logic for transient failures.
    """
    def __init__(self, callback):
        self.callback = callback
        self.voice_id = settings.elevenlabs_voice_id

    async def connect(self):
        """Validates config. Actual WS connection is made per-utterance in stream_text()."""
        if not settings.elevenlabs_api_key:
            raise RuntimeError("ELEVENLABS_API_KEY is not set in .env")
        if not self.voice_id:
            raise RuntimeError("ELEVENLABS_VOICE_ID is not set in .env")
        print("[TTS] ElevenLabs service ready (per-utterance connections)")

    async def _open_connection(self):
        """Opens a fresh WebSocket to ElevenLabs for a single utterance."""
        uri = f"wss://api.elevenlabs.io/v1/text-to-speech/{self.voice_id}/stream-input?model_id=eleven_flash_v2_5&output_format=pcm_24000"

        ws = await websockets.connect(uri, open_timeout=10)
        # Send the BOS (Beginning of Stream) message with API key
        await ws.send(json.dumps({
            "text": " ",
            "voice_settings": {"stability": 0.5, "similarity_boost": 0.8},
            "xi_api_key": settings.elevenlabs_api_key
        }))
        return ws

    async def stream_text(self, text: str, flush: bool = False):
        """Opens a fresh connection, sends text, reads all audio chunks, then closes.
        Retries up to 2 times on transient failures."""
        max_retries = 2
        for attempt in range(max_retries + 1):
            ws = None
            try:
                ws = await self._open_connection()

                # Send the text
                await ws.send(json.dumps({
                    "text": text,
                    "try_trigger_generation": True,
                }))

                # Send the EOS (End of Stream) flush message
                await ws.send(json.dumps({
                    "text": "",
                    "flush": True
                }))

                # Read all audio chunks until ElevenLabs signals completion
                audio_received = False
                while True:
                    try:
                        message = await asyncio.wait_for(ws.recv(), timeout=10.0)
                        data = json.loads(message)

                        if data.get("audio"):
                            audio_bytes = base64.b64decode(data["audio"])
                            await self.callback(audio_bytes)
                            audio_received = True

                        if data.get("isFinal"):
                            print("[TTS] Received isFinal signal")
                            break

                    except asyncio.TimeoutError:
                        # If we already got audio, this is fine — isFinal may not come
                        if audio_received:
                            print("[TTS] Timeout after receiving audio — assuming stream complete")
                        else:
                            print("[TTS] Timeout with no audio received")
                        break

                # Success — no need to retry
                return

            except ConnectionClosed as e:
                error_msg = str(e)
                if "policy violation" in error_msg.lower():
                    print(f"[TTS] ElevenLabs POLICY ERROR: {e}")
                    print(f"[TTS] Voice ID '{self.voice_id}' may not be available on your plan.")
                    return  # Don't retry policy errors
                else:
                    print(f"[TTS] Connection closed (attempt {attempt + 1}/{max_retries + 1}): {e}")
                    if attempt < max_retries:
                        await asyncio.sleep(min(2 ** attempt, 4))
                        continue
            except asyncio.TimeoutError:
                print(f"[TTS] Connection timeout (attempt {attempt + 1}/{max_retries + 1})")
                if attempt < max_retries:
                    await asyncio.sleep(min(2 ** attempt, 4))
                    continue
            except Exception as e:
                print(f"[TTS] Error streaming TTS (attempt {attempt + 1}/{max_retries + 1}): {e}")
                if attempt < max_retries:
                    await asyncio.sleep(min(2 ** attempt, 4))
                    continue
            finally:
                if ws:
                    try:
                        await ws.close()
                    except Exception:
                        pass

    async def close(self):
        """No persistent connection to close — connections are per-utterance."""
        pass
