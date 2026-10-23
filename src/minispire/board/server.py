"""Local HTTP server for the board: replays logged runs and plays live runs against the engine.

Single-user tool. Replay indexes and live sessions are process-global; nothing is persisted.
"""

from __future__ import annotations

import csv
import json
import re
import threading
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np

from minispire.agents import AGENTS
from minispire.agents.base import Agent
from minispire.data import GameData
from minispire.engine.combat import legal_actions
from minispire.engine.run import new_run, run_step
from minispire.evaluate import decision_record

STATIC_DIR = Path(__file__).resolve().parent / "static"
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
}
MAX_SESSIONS = 32
_SEED_RE = re.compile(rb'^\{"seed": (\d+)')
_AGENT_RE = re.compile(r"[A-Za-z0-9_-]+")


class ReplayIndex:
    """Byte offsets of each seed's lines in one JSONL log, so a seed loads without rereading
    the whole file."""

    def __init__(self, path: Path):
        self.path = path
        self.mtime = path.stat().st_mtime
        self.offsets: dict[int, list[int]] = {}
        with path.open("rb") as f:
            pos = 0
            for line in f:
                m = _SEED_RE.match(line)
                if m:
                    self.offsets.setdefault(int(m.group(1)), []).append(pos)
                pos += len(line)

    @property
    def seeds(self) -> list[int]:
        return sorted(self.offsets)

    def records(self, seed: int) -> list[dict]:
        out = []
        with self.path.open("rb") as f:
            for pos in self.offsets.get(seed, []):
                f.seek(pos)
                out.append(json.loads(f.readline()))
        return out


class LiveSession:
    def __init__(self, data: GameData, seed: int, agent: Agent):
        self.data = data
        self.seed = seed
        self.agent = agent
        self.rng = np.random.default_rng(seed)
        self.agent_rng = np.random.default_rng([seed, 1])
        self.run = new_run(data, self.rng)
        self.record = self._snapshot()

    def _snapshot(self) -> dict:
        legal = legal_actions(self.data, self.run.combat)
        values = self.agent.action_values(self.data, self.run.combat, legal) if legal else None
        suggestion = None
        if legal:
            pick = self.agent.act(self.data, self.run.combat, legal, self.agent_rng)
            suggestion = legal.index(pick)
        rec = decision_record(self.data, self.run, self.agent.name, self.seed, legal, values, None)
        rec["suggestion"] = suggestion
        return rec

    def step(self, action_index: int) -> dict:
        legal = legal_actions(self.data, self.run.combat)
        if not 0 <= action_index < len(legal):
            raise IndexError(f"action {action_index} out of range for {len(legal)} legal actions")
        self.run = run_step(self.data, self.run, legal[action_index], self.rng)
        self.record = self._snapshot()
        return self.record


@dataclass
class Board:
    data: GameData
    runs_dir: Path
    indexes: dict[str, ReplayIndex] = field(default_factory=dict)
    sessions: dict[str, LiveSession] = field(default_factory=dict)
    next_session: int = 0
    lock: threading.Lock = field(default_factory=threading.Lock)

    def meta(self) -> dict:
        d = self.data
        return {
            "cards": {
                c.id: {
                    "name": c.name,
                    "cost": c.cost,
                    "type": c.type,
                    "damage": c.damage,
                    "block": c.block,
                    "vulnerable": c.vulnerable,
                }
                for c in d.cards.values()
            },
            "enemies": {
                e.id: {
                    "name": e.name,
                    "moves": {
                        m.id: {
                            "name": m.name,
                            "type": m.type,
                            "damage": m.damage,
                            "hits": m.hits,
                            "block": m.block,
                            "strength": m.strength,
                            "vulnerable": m.vulnerable,
                            "shrink": m.shrink,
                        }
                        for m in e.moves.values()
                    },
                }
                for e in d.enemies.values()
            },
            "player": {"max_hp": d.player.max_hp, "energy": d.player.energy},
            "agents": sorted(AGENTS),
            "fights": len(d.fights),
        }

    def index(self, agent: str) -> ReplayIndex | None:
        if not _AGENT_RE.fullmatch(agent):
            return None
        path = self.runs_dir / f"{agent}.jsonl"
        if not path.exists():
            return None
        with self.lock:
            idx = self.indexes.get(agent)
            if idx is None or idx.mtime != path.stat().st_mtime:
                idx = self.indexes[agent] = ReplayIndex(path)
            return idx

    def replays(self) -> list[dict]:
        out = []
        for path in sorted(self.runs_dir.glob("*.jsonl")):
            agent = path.stem
            idx = self.index(agent)
            summary: dict[int, dict] = {}
            csv_path = self.runs_dir / f"{agent}.csv"
            if csv_path.exists():
                with csv_path.open(newline="") as f:
                    for row in csv.DictReader(f):
                        summary[int(row["seed"])] = {
                            "cleared": int(row["cleared"]),
                            "final_hp": int(row["final_hp"]),
                        }
            out.append(
                {
                    "agent": agent,
                    "seeds": [{"seed": s, **summary.get(s, {})} for s in idx.seeds],
                }
            )
        return out

    def new_session(self, seed: int, agent_name: str) -> tuple[str, dict]:
        if agent_name not in AGENTS:
            raise KeyError(agent_name)
        session = LiveSession(self.data, seed, AGENTS[agent_name]())
        with self.lock:
            sid = str(self.next_session)
            self.next_session += 1
            self.sessions[sid] = session
            while len(self.sessions) > MAX_SESSIONS:
                self.sessions.pop(next(iter(self.sessions)))
        return sid, session.record


def make_handler(board: Board) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # quiet
            pass

        def do_GET(self):
            url = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            if url.path == "/":
                return self._static("index.html")
            if url.path.startswith("/static/"):
                return self._static(url.path[len("/static/") :])
            if url.path == "/api/meta":
                return self._json(board.meta())
            if url.path == "/api/replays":
                return self._json(board.replays())
            if url.path == "/api/replay":
                idx = board.index(q.get("agent", ""))
                if idx is None:
                    return self._error(HTTPStatus.NOT_FOUND, "no log for that agent")
                try:
                    seed = int(q["seed"])
                except (KeyError, ValueError):
                    return self._error(HTTPStatus.BAD_REQUEST, "seed must be an integer")
                recs = idx.records(seed)
                if not recs:
                    return self._error(HTTPStatus.NOT_FOUND, "seed not in log")
                return self._json(recs)
            return self._error(HTTPStatus.NOT_FOUND, "no such route")

        def do_POST(self):
            url = urlparse(self.path)
            try:
                body = json.loads(
                    self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}"
                )
            except json.JSONDecodeError:
                return self._error(HTTPStatus.BAD_REQUEST, "body must be JSON")
            if url.path == "/api/live/new":
                try:
                    sid, rec = board.new_session(
                        int(body.get("seed", 0)), body.get("agent", "greedy")
                    )
                except KeyError:
                    return self._error(HTTPStatus.BAD_REQUEST, "unknown agent")
                return self._json({"session": sid, "record": rec})
            if url.path == "/api/live/step":
                session = board.sessions.get(str(body.get("session")))
                if session is None:
                    return self._error(HTTPStatus.NOT_FOUND, "no such session")
                try:
                    rec = session.step(int(body.get("action", -1)))
                except (IndexError, ValueError) as e:
                    return self._error(HTTPStatus.BAD_REQUEST, str(e))
                return self._json({"record": rec})
            return self._error(HTTPStatus.NOT_FOUND, "no such route")

        def _static(self, name: str):
            path = (STATIC_DIR / name).resolve()
            if STATIC_DIR not in path.parents or not path.is_file():
                return self._error(HTTPStatus.NOT_FOUND, "no such file")
            body = path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header(
                "Content-Type", CONTENT_TYPES.get(path.suffix, "application/octet-stream")
            )
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, obj, status: HTTPStatus = HTTPStatus.OK):
            body = json.dumps(obj).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _error(self, status: HTTPStatus, message: str):
            self._json({"error": message}, status)

    return Handler


def make_server(board: Board, host: str = "127.0.0.1", port: int = 8765) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), make_handler(board))
