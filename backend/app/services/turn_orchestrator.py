import json
import asyncio
from enum import Enum
from fastapi import WebSocket
from ..config import settings
from .stt_service import STTService
from .tts_service import TTSService
from .llm_service import LLMService
from ..repositories.session_repository import SessionRepository
from ..repositories.conversation_repository import ConversationRepository

class TurnState(Enum):
    IDLE = 1
    LISTENING = 2
    THINKING = 3
    SPEAKING = 4

class TurnOrchestrator:
    def __init__(self, websocket: WebSocket, user_id: int, session_id: int):
        self.websocket = websocket
        self.user_id = user_id
        self.session_id = session_id
        self.state = TurnState.IDLE
        self.turn_queue = asyncio.Queue()

        self.session_repo = SessionRepository()
        self.conv_repo = ConversationRepository()
        self.llm_service = LLMService()
        self.stt_service = STTService(callback=self.stt_callback)
        self.tts_service = TTSService(callback=self.tts_callback)

        self.current_utterance = ""
        self.history = []
        self.worker_task = None
        self.topic = "Free Conversation"
        self._ws_lock = asyncio.Lock()
        self._feedback_tasks: set[asyncio.Task] = set()

    def _is_ws_open(self) -> bool:
        """Safely check if the WebSocket is still open."""
        try:
            return self.websocket.client_state.name == 'CONNECTED'
        except Exception:
            return False

    async def _safe_send_json(self, data: dict):
        """Send JSON over WebSocket with lock to prevent concurrent sends."""
        async with self._ws_lock:
            if self._is_ws_open():
                try:
                    await self.websocket.send_json(data)
                except Exception as e:
                    print(f"[Orchestrator] Failed to send JSON: {e}")

    async def _safe_send_bytes(self, data: bytes):
        """Send bytes over WebSocket with lock to prevent concurrent sends."""
        async with self._ws_lock:
            if self._is_ws_open():
                try:
                    await self.websocket.send_bytes(data)
                except Exception as e:
                    print(f"[Orchestrator] Failed to send bytes: {e}")

    async def initialize(self):
        # Load history if resuming
        self.history = await self.conv_repo.get_session_history(self.session_id)

        try:
            await self.stt_service.connect()
        except Exception as e:
            await self.send_error(f"STT connection failed: {e}")
            raise

        try:
            await self.tts_service.connect()
        except Exception as e:
            await self.send_error(f"TTS configuration invalid: {e}")
            raise

        self.worker_task = asyncio.create_task(self._turn_worker())

    async def stt_callback(self, data: dict):
        text = data.get("text", "").strip()

        if text and self._is_ws_open():
            await self._safe_send_json(data)

        if data.get("is_final") and text:
            self.current_utterance += " " + text
            # Send final_transcript for UI sync
            if self._is_ws_open():
                await self._safe_send_json({"type": "final_transcript", "text": text})

        if data.get("speech_final"):
            user_text = self.current_utterance.strip()
            # Reset immediately
            self.current_utterance = ""

            # Input Guard
            if len(user_text) >= 2:
                await self.turn_queue.put(user_text)

    async def force_turn_end(self):
        user_text = self.current_utterance.strip()
        self.current_utterance = ""
        if len(user_text) >= 2:
            await self.turn_queue.put(user_text)

    async def tts_callback(self, audio_bytes: bytes):
        await self._safe_send_bytes(audio_bytes)

    async def send_audio_to_stt(self, audio_data: bytes):
        if self.state == TurnState.IDLE:
            self.state = TurnState.LISTENING
        await self.stt_service.send_audio(audio_data)

    async def _turn_worker(self):
        try:
            while True:
                user_text = await self.turn_queue.get()
                try:
                    self.state = TurnState.THINKING

                    # Log conversation before passing to LLM to ensure accuracy
                    await self.conv_repo.log_conversation(self.session_id, "user", user_text)
                    self.history.append({"role": "user", "content": user_text})

                    # Call 1: Spoken Reply
                    try:
                        spoken_reply_json = await self.llm_service.generate_spoken_reply(user_text, self.history, self.topic)
                        try:
                            reply_data = json.loads(spoken_reply_json)
                            spoken_reply = reply_data.get("spoken_reply", "")
                        except (json.JSONDecodeError, TypeError):
                            print(f"[Orchestrator] Failed to parse spoken reply JSON, using raw text")
                            spoken_reply = spoken_reply_json or "I'm sorry, I didn't catch that. Could you repeat?"
                    except Exception as e:
                        await self.send_error(f"LLM Reply Generation failed: {e}")
                        spoken_reply = "I'm sorry, I encountered an error while thinking. Could you please repeat that?"

                    # Call 2: Correction Feedback (background with tracked task)
                    history_snapshot = list(self.history)
                    task = asyncio.create_task(self._generate_and_send_feedback(user_text, history_snapshot))
                    self._feedback_tasks.add(task)
                    task.add_done_callback(self._feedback_tasks.discard)

                    if spoken_reply:
                        await self.conv_repo.log_conversation(self.session_id, "assistant", spoken_reply)
                        self.history.append({"role": "assistant", "content": spoken_reply})

                        # Cap history to prevent memory exhaustion
                        max_kept = settings.max_history_turns * 2
                        if len(self.history) > max_kept:
                            self.history = self.history[-settings.max_history_turns:]

                        self.state = TurnState.SPEAKING
                        if self._is_ws_open():
                            await self._safe_send_json({"type": "response", "text": spoken_reply})
                            await self._safe_send_json({"type": "tts_start"})
                            try:
                                await self.tts_service.stream_text(spoken_reply, flush=True)
                            except Exception as e:
                                await self.send_error(f"TTS streaming failed: {e}")
                            if self._is_ws_open():
                                await self._safe_send_json({"type": "tts_end"})

                except Exception as e:
                    await self.send_error(f"Turn processing error: {e}")
                finally:
                    self.state = TurnState.IDLE
                    self.turn_queue.task_done()
        except asyncio.CancelledError:
            pass  # Clean shutdown

    async def _generate_and_send_feedback(self, user_text: str, history_snapshot: list[dict]):
        try:
            feedback_json = await self.llm_service.generate_correction_feedback(user_text, history_snapshot, self.topic)
            try:
                feedback_data = json.loads(feedback_json)
            except (json.JSONDecodeError, TypeError):
                print(f"[Orchestrator] Failed to parse feedback JSON")
                return

            if self._is_ws_open():
                await self._safe_send_json({"type": "feedback", "data": feedback_data})

            for mistake in feedback_data.get("correction_feedback", []):
                try:
                    await self.conv_repo.log_mistake(
                        self.user_id, self.session_id,
                        mistake.get("original_text", ""),
                        mistake.get("corrected_text", ""),
                        mistake.get("error_type", "none"),
                        mistake.get("explanation", ""),
                        mistake.get("severity", "none")
                    )
                except Exception as e:
                    print(f"[Orchestrator] Failed to log mistake: {e}")
        except Exception as e:
            print(f"[Orchestrator] Feedback generation failed: {e}")

    async def send_error(self, message: str):
        print(f"[Orchestrator ERROR] {message}")
        if self._is_ws_open():
            await self._safe_send_json({"type": "error", "message": message})
        self.state = TurnState.IDLE

    async def close(self):
        # Cancel all tracked feedback tasks
        for task in self._feedback_tasks:
            task.cancel()
        self._feedback_tasks.clear()

        if self.worker_task:
            self.worker_task.cancel()

        try:
            await self.stt_service.close()
        except Exception:
            pass
        try:
            await self.tts_service.close()
        except Exception:
            pass
