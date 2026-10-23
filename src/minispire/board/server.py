"""HTTP server for the board: replays seeded runs and plays live runs against the engine.

Stateless, so it runs unchanged as a local server or a serverless function. The engine is
deterministic given a seed, so a replay is recomputed from `(agent, seed)` and a live game is
recomputed from `(agent, seed, actions so far)` on every request; nothing is kept between
requests.
"""

from __future__ import annotations

import io
import json
import os
import time
from dataclasses import asdict, dataclass
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np

from minispire.agents import AGENTS
from minispire.board import auth
from minispire.data import GameData
from minispire.engine.combat import legal_actions
from minispire.engine.run import new_run, run_step
from minispire.evaluate import decision_record, play_run

STATIC_DIR = Path(__file__).resolve().parent / "static"
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
}
MAX_SEED = 2**31 - 1
MAX_ACTIONS = 3000  # a full run is under 200 decisions; this only bounds a hostile request
MAX_PAGE = 100
PUBLIC_PATHS = {"/login", "/static/login.css", "/api/login", "/api/logout"}


class BadRequest(ValueError):
    pass


def _agent(name) -> str:
    if name not in AGENTS:
        raise BadRequest("unknown agent")
    return name


def _seed(value) -> int:
    try:
        seed = int(value)
    except (TypeError, ValueError):
        raise BadRequest("seed must be an integer") from None
    if not 0 <= seed <= MAX_SEED:
        raise BadRequest("seed out of range")
    return seed


def replay_records(data: GameData, agent: str, seed: int) -> list[dict]:
    buf = io.StringIO()
    play_run(data, AGENTS[agent](), seed, log=buf)
    return [json.loads(line) for line in buf.getvalue().splitlines()]


def live_records(
    data: GameData, agent_name: str, seed: int, actions: list[int], auto: str | None = None
) -> tuple[list[int], list[dict]]:
    """Rebuild a live game from its seed and the legal-action indices taken so far, then
    return the decision records from the last given action on.

    With `auto="fight"` the agent keeps playing its own suggestion until the current fight ends
    (or the run does), and every intermediate record is returned. The agent is asked for a
    suggestion at every decision, replayed or not, so its rng stream matches the original game.
    """
    agent = AGENTS[agent_name]()
    rng = np.random.default_rng(seed)
    agent_rng = np.random.default_rng([seed, 1])
    run = new_run(data, rng)
    taken = list(actions)
    out: list[dict] = []

    def snapshot() -> tuple[dict, int | None]:
        legal = legal_actions(data, run.combat)
        values = agent.action_values(data, run.combat, legal) if legal else None
        suggestion = legal.index(agent.act(data, run.combat, legal, agent_rng)) if legal else None
        rec = decision_record(data, run, agent.name, seed, legal, values, None)
        rec["suggestion"] = suggestion
        return rec, suggestion

    rec, suggestion = snapshot()
    if not taken:
        out.append(rec)
    for n, i in enumerate(taken):
        legal = legal_actions(data, run.combat)
        if not isinstance(i, int) or not 0 <= i < len(legal):
            raise BadRequest(f"action {n} ({i!r}) is not one of {len(legal)} legal actions")
        run = run_step(data, run, legal[i], rng)
        rec, suggestion = snapshot()
        if n == len(taken) - 1:
            out.append(rec)

    if auto == "fight":
        fight = run.fight_index
        while not run.done and run.fight_index == fight and len(taken) < MAX_ACTIONS:
            legal = legal_actions(data, run.combat)
            taken.append(suggestion)
            run = run_step(data, run, legal[suggestion], rng)
            rec, suggestion = snapshot()
            out.append(rec)
    return taken, out


@dataclass
class Board:
    data: GameData
    # None disables the login; see `from_env` for when that is allowed.
    password: str | None = None
    secure_cookies: bool = False
    misconfigured: bool = False

    @classmethod
    def from_env(cls, data: GameData) -> Board:
        """`BOARD_PASSWORD` turns the login on. On Vercel (`VERCEL` is set) a missing password
        fails closed: every request gets 503 instead of an open site."""
        password = os.environ.get("BOARD_PASSWORD") or None
        hosted = bool(os.environ.get("VERCEL"))
        return cls(
            data=data,
            password=password,
            secure_cookies=hosted,
            misconfigured=hosted and password is None,
        )

    def meta(self) -> dict:
        d = self.data
        return {
            "cards": {c.id: asdict(c) for c in d.cards.values()},
            "enemies": {
                e.id: {
                    "name": e.name,
                    "moves": {
                        m.id: {**asdict(m), "add_cards": dict(m.add_cards)}
                        for m in e.moves.values()
                    },
                }
                for e in d.enemies.values()
            },
            "encounters": {
                enc.id: {"name": enc.name, "pool": enc.pool} for enc in d.encounters.values()
            },
            "player": {"max_hp": d.player.max_hp, "energy": d.player.energy},
            "agents": sorted(AGENTS),
            "fights": len(d.fights),
            "auth": self.password is not None,
        }

    def summaries(self, agent: str, start: int, count: int) -> list[dict]:
        out = []
        for seed in range(start, start + count):
            run = play_run(self.data, AGENTS[agent](), seed)
            out.append(
                {"seed": seed, "cleared": int(run.won), "final_hp": max(run.combat.player.hp, 0)}
            )
        return out


def make_handler(board: Board) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # quiet
            pass

        # ---------- auth ----------

        def _authed(self) -> bool:
            if board.password is None:
                return True
            jar = SimpleCookie(self.headers.get("Cookie", ""))
            token = jar[auth.COOKIE].value if auth.COOKIE in jar else None
            return auth.token_valid(board.password, token)

        def _gate(self, path: str) -> bool:
            """True when the request may proceed; otherwise a response has been sent."""
            if board.misconfigured:
                self._text(HTTPStatus.SERVICE_UNAVAILABLE, "BOARD_PASSWORD is not set.")
                return False
            if path in PUBLIC_PATHS or self._authed():
                return True
            if path.startswith("/api/"):
                self._error(HTTPStatus.UNAUTHORIZED, "sign in first")
            else:
                self._redirect("/login")
            return False

        # ---------- routes ----------

        def do_GET(self):
            url = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            if not self._gate(url.path):
                return
            try:
                if url.path == "/":
                    return self._static("index.html")
                if url.path == "/login":
                    if board.password is None or self._authed():
                        return self._redirect("/")
                    return self._static("login.html")
                if url.path.startswith("/static/"):
                    return self._static(url.path[len("/static/") :])
                if url.path == "/api/logout":
                    return self._redirect(
                        "/login", cookie=auth.cookie_header("", board.secure_cookies, 0)
                    )
                if url.path == "/api/meta":
                    return self._json(board.meta())
                if url.path == "/api/replays":
                    agent = _agent(q.get("agent"))
                    start = _seed(q.get("start", 100_000))
                    count = min(max(int(q.get("count", 50)), 1), MAX_PAGE)
                    return self._json(board.summaries(agent, start, count))
                if url.path == "/api/replay":
                    return self._json(
                        replay_records(board.data, _agent(q.get("agent")), _seed(q.get("seed")))
                    )
            except BadRequest as e:
                return self._error(HTTPStatus.BAD_REQUEST, str(e))
            except ValueError:
                return self._error(HTTPStatus.BAD_REQUEST, "bad query")
            return self._error(HTTPStatus.NOT_FOUND, "no such route")

        def do_POST(self):
            url = urlparse(self.path)
            if not self._gate(url.path):
                return
            length = int(self.headers.get("Content-Length", 0) or 0)
            if length > 64_000:
                return self._error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "body too large")
            raw = self.rfile.read(length)
            if url.path == "/api/login":
                return self._login(raw)
            try:
                body = json.loads(raw or b"{}")
            except json.JSONDecodeError:
                return self._error(HTTPStatus.BAD_REQUEST, "body must be JSON")
            if not isinstance(body, dict):
                return self._error(HTTPStatus.BAD_REQUEST, "body must be a JSON object")
            try:
                if url.path == "/api/live":
                    actions = body.get("actions", [])
                    if not isinstance(actions, list) or len(actions) > MAX_ACTIONS:
                        raise BadRequest("actions must be a list of indices")
                    auto = body.get("auto")
                    if auto not in (None, "fight"):
                        raise BadRequest("auto must be 'fight' or absent")
                    taken, recs = live_records(
                        board.data,
                        _agent(body.get("agent")),
                        _seed(body.get("seed")),
                        actions,
                        auto,
                    )
                    return self._json({"actions": taken, "records": recs})
            except BadRequest as e:
                return self._error(HTTPStatus.BAD_REQUEST, str(e))
            return self._error(HTTPStatus.NOT_FOUND, "no such route")

        def _login(self, raw: bytes):
            if board.password is None:
                return self._redirect("/")
            attempt = parse_qs(raw.decode(errors="replace")).get("password", [""])[0]
            if not auth.password_matches(board.password, attempt):
                time.sleep(0.5)  # slows guessing; the real defence is a long password
                return self._redirect("/login?error=1")
            token = auth.make_token(board.password)
            return self._redirect("/", cookie=auth.cookie_header(token, board.secure_cookies))

        # ---------- responses ----------

        def _headers(self, status: HTTPStatus, content_type: str, length: int):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "same-origin")

        def _static(self, name: str):
            path = (STATIC_DIR / name).resolve()
            if STATIC_DIR not in path.parents or not path.is_file():
                return self._error(HTTPStatus.NOT_FOUND, "no such file")
            body = path.read_bytes()
            self._headers(
                HTTPStatus.OK, CONTENT_TYPES.get(path.suffix, "application/octet-stream"), len(body)
            )
            self.end_headers()
            self.wfile.write(body)

        def _json(self, obj, status: HTTPStatus = HTTPStatus.OK):
            body = json.dumps(obj).encode()
            self._headers(status, "application/json", len(body))
            self.end_headers()
            self.wfile.write(body)

        def _text(self, status: HTTPStatus, message: str):
            body = message.encode()
            self._headers(status, "text/plain; charset=utf-8", len(body))
            self.end_headers()
            self.wfile.write(body)

        def _error(self, status: HTTPStatus, message: str):
            self._json({"error": message}, status)

        def _redirect(self, location: str, cookie: str | None = None):
            self._headers(HTTPStatus.SEE_OTHER, "text/plain; charset=utf-8", 0)
            self.send_header("Location", location)
            if cookie:
                self.send_header("Set-Cookie", cookie)
            self.end_headers()

    return Handler


def make_server(board: Board, host: str = "127.0.0.1", port: int = 8765) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), make_handler(board))
