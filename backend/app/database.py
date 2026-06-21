import aiosqlite
import asyncio
import json
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Any, Optional

from .config import settings

# Singleton database connection
_db_connection: Optional[aiosqlite.Connection] = None
_db_lock = asyncio.Lock()

async def get_db() -> aiosqlite.Connection:
    """Get or create the singleton database connection."""
    global _db_connection
    if _db_connection is None:
        async with _db_lock:
            if _db_connection is None:  # Double-check after acquiring lock
                _db_connection = await aiosqlite.connect(settings.database_url)
                await _db_connection.execute("PRAGMA journal_mode = WAL;")
                await _db_connection.execute("PRAGMA busy_timeout = 5000;")
                _db_connection.row_factory = aiosqlite.Row
    return _db_connection

async def close_db():
    """Close the singleton database connection."""
    global _db_connection
    if _db_connection:
        try:
            await _db_connection.close()
        except Exception:
            pass
        _db_connection = None

async def init_db():
    db = await get_db()
    await db.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        display_name TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    await db.execute("""
    CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        session_date DATE NOT NULL,
        duration_seconds INTEGER DEFAULT 0,
        total_utterances INTEGER DEFAULT 0,
        total_corrections INTEGER DEFAULT 0,
        topic TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )
    """)

    await db.execute("""
    CREATE TABLE IF NOT EXISTS mistakes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        session_id INTEGER NOT NULL,
        original_text TEXT,
        corrected_text TEXT,
        error_type TEXT CHECK(error_type IN ('grammar', 'vocabulary', 'fluency', 'pronunciation', 'structure', 'none')),
        explanation TEXT,
        severity TEXT CHECK(severity IN ('minor', 'moderate', 'critical', 'none')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (session_id) REFERENCES sessions(id)
    )
    """)

    await db.execute("""
    CREATE TABLE IF NOT EXISTS conversation_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (session_id) REFERENCES sessions(id)
    )
    """)

    await db.execute("CREATE INDEX IF NOT EXISTS idx_sessions_user_date ON sessions(user_id, session_date)")
    await db.execute("CREATE INDEX IF NOT EXISTS idx_mistakes_session_id ON mistakes(session_id)")
    await db.execute("CREATE INDEX IF NOT EXISTS idx_mistakes_user_id ON mistakes(user_id)")
    await db.execute("CREATE INDEX IF NOT EXISTS idx_conversation_history_session_id ON conversation_history(session_id)")
    await db.commit()

async def get_or_create_user(display_name: str = "Guest") -> int:
    try:
        db = await get_db()
        cursor = await db.execute("SELECT id FROM users WHERE display_name = ?", (display_name,))
        row = await cursor.fetchone()
        if row:
            return row[0]
        else:
            cursor = await db.execute("INSERT INTO users (display_name) VALUES (?)", (display_name,))
            await db.commit()
            return cursor.lastrowid
    except Exception as e:
        print(f"[DB] Error in get_or_create_user: {e}")
        raise

async def get_user_streak(user_id: int) -> int:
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
        print(f"[DB] Error in get_user_streak: {e}")
        return 0
