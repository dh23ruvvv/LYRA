from fastapi import FastAPI, WebSocket, HTTPException, Depends, Header
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import asyncio

from .config import settings
from .database import init_db, close_db, get_or_create_user, get_user_streak
from .ws.handler import handle_audio_websocket
from .auth import create_access_token, verify_auth_header

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    await init_db()
    yield
    # Shutdown
    await close_db()

app = FastAPI(title="Lyra API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/api/health")
async def health_check():
    return {"status": "ok"}

@app.post("/api/user")
async def create_user(display_name: str = "Guest"):
    user_id = await get_or_create_user(display_name)
    token = create_access_token(user_id)
    return {"user_id": user_id, "token": token}

@app.get("/api/session/{user_id}/stats")
async def get_stats(user_id: int, auth: bool = Depends(verify_auth_header)):
    streak = await get_user_streak(user_id)
    return {"current_streak": streak}

@app.websocket("/ws/conversation/{user_id}")
async def conversation_ws(websocket: WebSocket, user_id: int):
    # Wait to accept until token is verified inside handle_audio_websocket
    await handle_audio_websocket(websocket, user_id)
