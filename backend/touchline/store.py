import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from pydantic import TypeAdapter

from .schemas import ActiveRun, FinishedRun, Fixture

Run = ActiveRun | FinishedRun
RUN = TypeAdapter(Run)


class RunStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            db.execute("PRAGMA journal_mode = WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY,
                    fixture_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    payload TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS recent_runs ON runs(created_at DESC);
                CREATE UNIQUE INDEX IF NOT EXISTS active_fixture ON runs(fixture_id)
                    WHERE status IN ('queued', 'running');
            """)
            for (payload,) in db.execute("SELECT payload FROM runs WHERE status IN ('queued', 'running')").fetchall():
                run = ActiveRun.model_validate_json(payload)
                self.save(FinishedRun(
                    id=run.id, fixture=run.fixture, created_at=run.created_at, stage=run.stage,
                    evidence=run.evidence, forecast=run.forecast, analysis=run.analysis,
                    tools=run.tools, usage=run.usage,
                    status="failed", message="The backend restarted during this run. Select Analyze to retry.",
                ), db)

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        db = sqlite3.connect(self.path, timeout=10)
        try:
            with db:
                yield db
        finally:
            db.close()

    def create(self, fixture: Fixture) -> tuple[ActiveRun, bool]:
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT payload FROM runs WHERE fixture_id = ? AND status IN ('queued', 'running')",
                (fixture.id,),
            ).fetchone()
            if row:
                return ActiveRun.model_validate_json(row[0]), False

            run = ActiveRun(
                id=str(uuid4()), fixture=fixture, created_at=datetime.now(UTC), status="queued", stage="fixture",
            )
            db.execute(
                "INSERT INTO runs(id, fixture_id, status, created_at, payload) VALUES (?, ?, ?, ?, ?)",
                (run.id, fixture.id, run.status, run.created_at.isoformat(), run.model_dump_json()),
            )
        return run, True

    def save(self, run: Run, db: sqlite3.Connection | None = None) -> None:
        if db is None:
            with self.connection() as transaction:
                self.save(run, transaction)
            return
        db.execute("UPDATE runs SET status = ?, payload = ? WHERE id = ?", (run.status, run.model_dump_json(), run.id))

    def get(self, run_id: str) -> Run | None:
        with self.connection() as db:
            row = db.execute("SELECT payload FROM runs WHERE id = ?", (run_id,)).fetchone()
        return RUN.validate_json(row[0]) if row else None

    def stream_snapshot(self, run_id: str) -> tuple[str, bool] | None:
        with self.connection() as db:
            row = db.execute("SELECT payload, status FROM runs WHERE id = ?", (run_id,)).fetchone()
        if row is None:
            return None
        payload, status = row
        if status in ("queued", "running"):
            return payload, True
        # Normalize saved runs from earlier versions once, on the final event.
        return FinishedRun.model_validate_json(payload).model_dump_json(), False

    def active(self, fixture_id: str) -> ActiveRun | None:
        with self.connection() as db:
            row = db.execute(
                "SELECT payload FROM runs WHERE fixture_id = ? AND status IN ('queued', 'running')",
                (fixture_id,),
            ).fetchone()
        return ActiveRun.model_validate_json(row[0]) if row else None

    def list(self, include_evidence: bool = True) -> list[Run]:
        with self.connection() as db:
            rows = db.execute("""
                SELECT CASE WHEN ? THEN payload ELSE json_remove(payload, '$.evidence') END
                FROM runs ORDER BY created_at DESC LIMIT ?
            """, (include_evidence, 50 if include_evidence else -1)).fetchall()
        return [RUN.validate_json(payload) for (payload,) in rows]
