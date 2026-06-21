from datetime import datetime, timezone, timedelta
from ..database import get_db

class SessionRepository:
    async def create_session(self, user_id: int, topic: str = "Free Conversation") -> int:
        try:
            today = datetime.now(timezone.utc).date().isoformat()
            db = await get_db()
            cursor = await db.execute(
                "INSERT INTO sessions (user_id, session_date, topic) VALUES (?, ?, ?)",
                (user_id, today, topic)
            )
            await db.commit()
            return cursor.lastrowid
        except Exception as e:
            print(f"[DB] Error creating session: {e}")
            raise

    async def get_latest_session(self, user_id: int):
        try:
            db = await get_db()
            cursor = await db.execute(
                "SELECT id, created_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
                (user_id,)
            )
            row = await cursor.fetchone()
            if row:
                return {"id": row[0], "created_at": row[1]}
            return None
        except Exception as e:
            print(f"[DB] Error getting latest session: {e}")
            return None

    async def get_user_streak(self, user_id: int) -> int:
        try:
            db = await get_db()
            cursor = await db.execute(
                "SELECT DISTINCT session_date FROM sessions WHERE user_id = ? ORDER BY session_date DESC",
                (user_id,)
            )
            rows = await cursor.fetchall()

            if not rows:
                return 0

            streak = 0
            today = datetime.now(timezone.utc).date()

            last_date = datetime.fromisoformat(rows[0][0]).date()
            if (today - last_date).days > 1:
                return 0

            current_expected_date = last_date
            for row in rows:
                session_date = datetime.fromisoformat(row[0]).date()
                if session_date == current_expected_date:
                    streak += 1
                    current_expected_date = current_expected_date - timedelta(days=1)
                else:
                    break

            return streak
        except Exception as e:
            print(f"[DB] Error getting user streak: {e}")
            return 0
