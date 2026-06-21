import asyncio
import json
import websockets
from websockets.exceptions import ConnectionClosed

from ..config import settings

class STTService:
    """
    Handles streaming audio to Deepgram and receiving transcripts.
    Features auto-reconnection with exponential backoff.
    """
    def __init__(self, callback):
        self.callback = callback
        self.ws = None
        self.listen_task = None
        self.keepalive_task = None
        self._connected = False
        self._reconnect_attempts = 0
        self._max_reconnects = 3
        self._send_error_logged = False

    @property
    def is_connected(self) -> bool:
        return self._connected

    async def connect(self):
        if not settings.deepgram_api_key:
            raise RuntimeError("DEEPGRAM_API_KEY is not set in .env")

        url = "wss://api.deepgram.com/v1/listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1&endpointing=500&keepalive=true&smart_format=true&language=en-IN&filler_words=false"
        headers = {"Authorization": f"Token {settings.deepgram_api_key}"}

        try:
            self.ws = await websockets.connect(
                url, additional_headers=headers, open_timeout=10
            )
            self._connected = True
            self._reconnect_attempts = 0
            self._send_error_logged = False
            self.listen_task = asyncio.create_task(self._listen())
            self.keepalive_task = asyncio.create_task(self._keepalive())
            print("[STT] Connected to Deepgram Nova-3")
        except Exception as e:
            self._connected = False
            raise RuntimeError(f"Failed to connect to Deepgram: {e}")

    async def _reconnect(self):
        """Attempt to reconnect to Deepgram with exponential backoff."""
        self._connected = False
        # Cancel existing tasks
        if self.keepalive_task:
            self.keepalive_task.cancel()
        if self.ws:
            try:
                await self.ws.close()
            except Exception:
                pass
            self.ws = None

        while self._reconnect_attempts < self._max_reconnects:
            self._reconnect_attempts += 1
            delay = min(2 ** self._reconnect_attempts, 8)
            print(f"[STT] Reconnecting in {delay}s (attempt {self._reconnect_attempts}/{self._max_reconnects})")
            await asyncio.sleep(delay)
            try:
                await self.connect()
                print("[STT] Reconnected successfully")
                return True
            except Exception as e:
                print(f"[STT] Reconnect attempt {self._reconnect_attempts} failed: {e}")
        
        print("[STT] All reconnection attempts exhausted")
        return False

    async def _keepalive(self):
        try:
            while True:
                await asyncio.sleep(10)
                if self.ws and self._connected:
                    try:
                        await self.ws.send(json.dumps({"type": "KeepAlive"}))
                    except Exception:
                        pass
        except asyncio.CancelledError:
            pass
        except Exception as e:
            print(f"[STT] Keepalive error: {e}")

    async def _listen(self):
        try:
            async for message in self.ws:
                data = json.loads(message)
                if "channel" in data:
                    transcript = data["channel"]["alternatives"][0]["transcript"]
                    is_final = data["is_final"]
                    speech_final = data.get("speech_final", False)

                    if transcript or speech_final:
                        await self.callback({
                            "type": "transcript",
                            "text": transcript,
                            "is_final": is_final,
                            "speech_final": speech_final
                        })
        except ConnectionClosed:
            print("[STT] Deepgram connection closed — attempting reconnect")
            self._connected = False
            reconnected = await self._reconnect()
            if not reconnected:
                print("[STT] Could not reconnect to Deepgram")
        except asyncio.CancelledError:
            pass
        except Exception as e:
            print(f"[STT] Deepgram listen error: {e}")
            self._connected = False

    async def send_audio(self, audio_data: bytes):
        if not self._connected or not self.ws:
            if not self._send_error_logged:
                print("[STT] Cannot send audio — not connected")
                self._send_error_logged = True
            return
        try:
            await self.ws.send(audio_data)
        except Exception as e:
            self._connected = False
            if not self._send_error_logged:
                print(f"[STT] Send audio failed: {e}")
                self._send_error_logged = True

    async def close(self):
        self._connected = False
        if self.ws:
            try:
                await self.ws.send(json.dumps({"type": "CloseStream"}))
                await self.ws.close()
            except Exception:
                pass
        if self.listen_task:
            self.listen_task.cancel()
        if self.keepalive_task:
            self.keepalive_task.cancel()
