import aiosqlite
from ..database import get_db

class ConversationRepository:
    async def log_mistake(self, user_id: int, session_id: int, original: str, corrected: str, error_type: str, explanation: str, severity: str):
        if error_type == "none" or severity == "none":
            return
        try:
            db = await get_db()
            await db.execute(
                "INSERT INTO mistakes (user_id, session_id, original_text, corrected_text, error_type, explanation, severity) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (user_id, session_id, original, corrected, error_type, explanation, severity)
            )
            await db.commit()
        except Exception as e:
            print(f"[DB] Error logging mistake: {e}")

    async def log_conversation(self, session_id: int, role: str, content: str):
        try:
            db = await get_db()
            await db.execute(
                "INSERT INTO conversation_history (session_id, role, content) VALUES (?, ?, ?)",
                (session_id, role, content)
            )
            await db.commit()
        except Exception as e:
            print(f"[DB] Error logging conversation: {e}")

    async def get_session_history(self, session_id: int) -> list[dict]:
        try:
            db = await get_db()
            cursor = await db.execute(
                "SELECT role, content FROM conversation_history WHERE session_id = ? ORDER BY created_at ASC",
                (session_id,)
            )
            rows = await cursor.fetchall()
            return [{"role": row[0], "content": row[1]} for row in rows]
        except Exception as e:
            print(f"[DB] Error getting session history: {e}")
            return []
