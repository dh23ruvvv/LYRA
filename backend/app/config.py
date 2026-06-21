import uuid
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List

class Settings(BaseSettings):
    deepgram_api_key: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    elevenlabs_api_key: str = ""
    elevenlabs_voice_id: str = "Xb7hH8MSUJpSbSDYk0k2"  # Alice voice
    database_url: str = "./lyra.db"
    cors_origins: List[str] = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"]

    # Security — defaults to random UUID if not set in .env (forces re-auth on restart)
    jwt_secret: str = ""

    # Bounds & Limits
    max_history_turns: int = 20
    session_grace_window_seconds: int = 60
    max_concurrent_sessions_per_user: int = 1
    max_turns_per_minute: int = 15
    max_session_duration_seconds: int = 86400  # 24 hours

    model_config = SettingsConfigDict(env_file=".env")

    def model_post_init(self, __context):
        if not self.jwt_secret:
            self.jwt_secret = str(uuid.uuid4())
            print("[Config] WARNING: No JWT_SECRET in .env — using random secret (tokens won't survive restart)")

settings = Settings()
