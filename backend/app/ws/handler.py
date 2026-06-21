import json
import asyncio
import time
from datetime import datetime, timezone
from fastapi import WebSocket, WebSocketDisconnect
from ..auth import verify_token_ws
from ..config import settings
from ..repositories.session_repository import SessionRepository
from ..services.turn_orchestrator import TurnOrchestrator

class ConnectionManager:
    def __init__(self):
        self.active_connections: dict[int, list[WebSocket]] = {}
        self.user_turns: dict[int, list[float]] = {}
        self.session_starts: dict[WebSocket, float] = {}

    async def connect(self, websocket: WebSocket, user_id: int):
        # Enforce max concurrent sessions per user
        user_conns = self.active_connections.get(user_id, [])
        if len(user_conns) >= settings.max_concurrent_sessions_per_user:
            await websocket.close(code=1008, reason="Max concurrent sessions reached")
            raise Exception("Max concurrent sessions reached")

        await websocket.accept()
        if user_id not in self.active_connections:
            self.active_connections[user_id] = []
        self.active_connections[user_id].append(websocket)
        self.session_starts[websocket] = time.time()

    def disconnect(self, websocket: WebSocket, user_id: int):
        if user_id in self.active_connections and websocket in self.active_connections[user_id]:
            self.active_connections[user_id].remove(websocket)
        if websocket in self.session_starts:
            del self.session_starts[websocket]

    def check_session_duration(self, websocket: WebSocket) -> bool:
        """Check if session has exceeded max duration."""
        now = time.time()
        start_time = self.session_starts.get(websocket, now)
        return (now - start_time) <= settings.max_session_duration_seconds

    def check_turn_rate(self, user_id: int) -> bool:
        """Check if user has exceeded turns per minute. Called only on actual turns."""
        now = time.time()
        if user_id not in self.user_turns:
            self.user_turns[user_id] = []

        # Window of 60 seconds
        self.user_turns[user_id] = [t for t in self.user_turns[user_id] if now - t < 60]

        if len(self.user_turns[user_id]) >= settings.max_turns_per_minute:
            return False

        self.user_turns[user_id].append(now)
        return True

manager = ConnectionManager()

async def handle_audio_websocket(websocket: WebSocket, user_id: int):
    # Item 1: Security Auth
    token = websocket.query_params.get("token")
    if not token or not verify_token_ws(token, user_id):
        await websocket.close(code=1008, reason="Invalid or missing authentication token")
        return

    try:
        await manager.connect(websocket, user_id)
    except Exception:
        return

    session_repo = SessionRepository()

    # Item 7: Session Lifecycle & Reconnect Grace Window
    session_id = None
    latest_session = await session_repo.get_latest_session(user_id)
    if latest_session:
        created_at_str = latest_session["created_at"]
        try:
            # Try ISO format first, then fallback
            try:
                created_at = datetime.fromisoformat(created_at_str).replace(tzinfo=timezone.utc)
            except ValueError:
                created_at = datetime.strptime(created_at_str, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
            now = datetime.now(timezone.utc)
            if (now - created_at).total_seconds() < settings.session_grace_window_seconds:
                session_id = latest_session["id"]
                print(f"[WS] Resuming session {session_id}")
        except (ValueError, TypeError) as e:
            print(f"[WS] Could not parse session timestamp: {e}")

    if not session_id:
        session_id = await session_repo.create_session(user_id)
        print(f"[WS] Created new session {session_id}")

    orchestrator = TurnOrchestrator(websocket, user_id, session_id)

    try:
        await orchestrator.initialize()
    except Exception as e:
        print(f"[WS] Orchestrator init failed: {e}")
        manager.disconnect(websocket, user_id)
        try:
            await websocket.close()
        except Exception:
            pass
        return

    try:
        while True:
            # Check session duration (cheap, no list operations)
            if not manager.check_session_duration(websocket):
                await orchestrator.send_error("Session duration limit reached. Please reconnect.")
                await websocket.close(code=1008, reason="Session duration limit")
                break

            message = await websocket.receive()

            if "bytes" in message:
                # Binary audio — just forward to STT, no rate limiting here
                await orchestrator.send_audio_to_stt(message["bytes"])
            elif "text" in message:
                try:
                    data = json.loads(message["text"])
                    if data.get("type") == "ping":
                        await websocket.send_json({"type": "pong"})
                    elif data.get("type") == "user_stopped_speaking":
                        await orchestrator.force_turn_end()
                except json.JSONDecodeError:
                    pass

    except WebSocketDisconnect:
        print("[WS] Client disconnected")
    except Exception as e:
        print(f"[WS] Error: {e}")
    finally:
        manager.disconnect(websocket, user_id)
        await orchestrator.close()
