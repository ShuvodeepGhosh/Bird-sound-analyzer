import json
import logging
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.core.config import settings

logger = logging.getLogger("birdsense.services.session_store")


def _sqlite_path_from_url(db_url: str) -> str:
    if db_url.startswith("sqlite:///"):
        return db_url[len("sqlite:///"):]
    return "./birdsense.db"


class SessionStore:
    def __init__(self, db_path: Optional[str] = None):
        self._db_path = db_path or _sqlite_path_from_url(settings.DATABASE_URL)
        self._lock = threading.Lock()
        self._initialized = False

    def _connect(self) -> sqlite3.Connection:
        if self._db_path != ":memory:":
            Path(self._db_path).parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self._db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def init_db(self) -> None:
        with self._lock:
            if self._initialized:
                return
            with self._connect() as conn:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS analysis_sessions (
                        id TEXT PRIMARY KEY,
                        filename TEXT NOT NULL,
                        duration_seconds REAL NOT NULL,
                        analysis_time_ms INTEGER NOT NULL,
                        lat REAL,
                        lon REAL,
                        created_at TEXT NOT NULL,
                        detections_json TEXT NOT NULL,
                        unique_species_count INTEGER NOT NULL,
                        total_detections INTEGER NOT NULL
                    )
                    """
                )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON analysis_sessions (created_at DESC)"
                )
            self._initialized = True

    def save_session(
        self,
        *,
        filename: str,
        duration_seconds: float,
        analysis_time_ms: int,
        detections: List[Dict[str, Any]],
        lat: Optional[float] = None,
        lon: Optional[float] = None,
    ) -> Tuple[str, str]:
        self.init_db()
        session_id = uuid.uuid4().hex[:12]
        created_at = datetime.now(timezone.utc).isoformat()
        unique_species = len({d["scientific_name"] for d in detections})
        total_detections = len(detections)

        with self._lock:
            with self._connect() as conn:
                conn.execute(
                    """
                    INSERT INTO analysis_sessions (
                        id, filename, duration_seconds, analysis_time_ms,
                        lat, lon, created_at, detections_json,
                        unique_species_count, total_detections
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        session_id,
                        filename,
                        duration_seconds,
                        analysis_time_ms,
                        lat,
                        lon,
                        created_at,
                        json.dumps(detections),
                        unique_species,
                        total_detections,
                    ),
                )
        return session_id, created_at

    def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        self.init_db()
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT * FROM analysis_sessions WHERE id = ?",
                    (session_id,),
                ).fetchone()
        if row is None:
            return None
        return {
            "id": row["id"],
            "filename": row["filename"],
            "duration_seconds": row["duration_seconds"],
            "analysis_time_ms": row["analysis_time_ms"],
            "lat": row["lat"],
            "lon": row["lon"],
            "created_at": row["created_at"],
            "detections": json.loads(row["detections_json"]),
        }

    def list_sessions(self, limit: int = 50) -> List[Dict[str, Any]]:
        self.init_db()
        with self._lock:
            with self._connect() as conn:
                rows = conn.execute(
                    "SELECT * FROM analysis_sessions ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
        summaries: List[Dict[str, Any]] = []
        for row in rows:
            detections = json.loads(row["detections_json"])
            top_species: List[str] = []
            seen: set[str] = set()
            for d in sorted(detections, key=lambda x: x.get("confidence", 0), reverse=True):
                name = d.get("common_name")
                if name and name not in seen:
                    seen.add(name)
                    top_species.append(name)
                if len(top_species) >= 4:
                    break
            summaries.append({
                "id": row["id"],
                "filename": row["filename"],
                "duration_seconds": row["duration_seconds"],
                "analysis_time_ms": row["analysis_time_ms"],
                "unique_species_count": row["unique_species_count"],
                "total_detections": row["total_detections"],
                "lat": row["lat"],
                "lon": row["lon"],
                "created_at": row["created_at"],
                "top_species": top_species,
            })
        return summaries

    def delete_session(self, session_id: str) -> bool:
        self.init_db()
        with self._lock:
            with self._connect() as conn:
                cursor = conn.execute(
                    "DELETE FROM analysis_sessions WHERE id = ?",
                    (session_id,),
                )
                return cursor.rowcount > 0


# Singleton instance
session_store = SessionStore()
