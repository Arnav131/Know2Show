"""SQLite session metadata, transcript storage, and WebSocket event sequence log."""

import json
import time
from pathlib import Path
from typing import Any

import aiosqlite

from app.graph.state import WSEventEnvelope, WSEventType
from app.scoring.schemas import InterviewReport


class SessionStore:
    """Async SQLite repository for session state, transcripts, and WS event replay."""

    def __init__(self, conn: aiosqlite.Connection) -> None:
        self._conn = conn

    @classmethod
    async def open(cls, db_path: str | Path) -> "SessionStore":
        conn_str = str(db_path)
        if conn_str != ":memory:":
            Path(conn_str).parent.mkdir(parents=True, exist_ok=True)
        conn = await aiosqlite.connect(conn_str)
        conn.row_factory = aiosqlite.Row
        store = cls(conn)
        await store.setup()
        return store

    async def close(self) -> None:
        await self._conn.close()

    async def setup(self) -> None:
        await self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                session_id TEXT PRIMARY KEY,
                role_name TEXT NOT NULL,
                status TEXT NOT NULL,
                webhook_url TEXT,
                consent_store_audio INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL,
                completed_at REAL,
                report_json TEXT
            );

            CREATE TABLE IF NOT EXISTS transcripts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL,
                turn_index INTEGER NOT NULL,
                competency TEXT NOT NULL,
                question_id TEXT NOT NULL,
                transcript_text TEXT NOT NULL,
                created_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ws_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL,
                seq INTEGER NOT NULL,
                event_type TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                UNIQUE(session_id, seq)
            );
            """
        )
        await self._conn.commit()

    async def create_session(
        self,
        *,
        session_id: str,
        role_name: str,
        status: str = "awaiting_answer",
        webhook_url: str | None = None,
        consent_store_audio: bool = False,
    ) -> None:
        await self._conn.execute(
            """
            INSERT INTO sessions (
                session_id, role_name, status, webhook_url, consent_store_audio, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                role_name,
                status,
                webhook_url,
                1 if consent_store_audio else 0,
                time.time(),
            ),
        )
        await self._conn.commit()

    async def get_session(self, session_id: str) -> dict[str, Any] | None:
        cur = await self._conn.execute(
            "SELECT * FROM sessions WHERE session_id = ?",
            (session_id,),
        )
        row = await cur.fetchone()
        return dict(row) if row else None

    async def update_session_status(self, session_id: str, status: str) -> None:
        await self._conn.execute(
            "UPDATE sessions SET status = ? WHERE session_id = ?",
            (status, session_id),
        )
        await self._conn.commit()

    async def save_report(self, session_id: str, report: InterviewReport) -> None:
        await self._conn.execute(
            """
            UPDATE sessions
            SET status = 'completed', completed_at = ?, report_json = ?
            WHERE session_id = ?
            """,
            (time.time(), report.model_dump_json(), session_id),
        )
        await self._conn.commit()

    async def get_report(self, session_id: str) -> InterviewReport | None:
        session = await self.get_session(session_id)
        if not session or not session.get("report_json"):
            return None
        return InterviewReport.model_validate_json(session["report_json"])

    async def append_transcript_turn(
        self,
        *,
        session_id: str,
        turn_index: int,
        competency: str,
        question_id: str,
        transcript_text: str,
    ) -> None:
        await self._conn.execute(
            """
            INSERT INTO transcripts (
                session_id, turn_index, competency, question_id, transcript_text, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (session_id, turn_index, competency, question_id, transcript_text, time.time()),
        )
        await self._conn.commit()

    async def record_ws_event(
        self,
        session_id: str,
        event_type: WSEventType,
        data: dict[str, Any] | None = None,
    ) -> WSEventEnvelope:
        cur = await self._conn.execute(
            "SELECT COALESCE(MAX(seq), 0) FROM ws_events WHERE session_id = ?",
            (session_id,),
        )
        row = await cur.fetchone()
        next_seq = int(row[0]) + 1
        payload = data or {}
        envelope = WSEventEnvelope(
            type=event_type,
            session_id=session_id,
            seq=next_seq,
            data=payload,
        )
        await self._conn.execute(
            """
            INSERT INTO ws_events (session_id, seq, event_type, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            (session_id, next_seq, event_type, json.dumps(payload)),
        )
        await self._conn.commit()
        return envelope

    async def get_ws_events_after(
        self,
        session_id: str,
        last_seq: int = 0,
    ) -> list[WSEventEnvelope]:
        cur = await self._conn.execute(
            """
            SELECT session_id, seq, event_type, payload_json
            FROM ws_events
            WHERE session_id = ? AND seq > ?
            ORDER BY seq ASC
            """,
            (session_id, last_seq),
        )
        rows = await cur.fetchall()
        return [
            WSEventEnvelope(
                type=row["event_type"],
                session_id=row["session_id"],
                seq=row["seq"],
                data=json.loads(row["payload_json"]),
            )
            for row in rows
        ]

    async def delete_session_data(self, session_id: str) -> None:
        await self._conn.execute("DELETE FROM transcripts WHERE session_id = ?", (session_id,))
        await self._conn.execute("DELETE FROM ws_events WHERE session_id = ?", (session_id,))
        await self._conn.execute("DELETE FROM sessions WHERE session_id = ?", (session_id,))
        await self._conn.commit()
