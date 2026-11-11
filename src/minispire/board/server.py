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
from dataclasses import asdict, dataclass, field
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from minispire.agents import AGENTS
from minispire.board import auth
from minispire.data import GameData
from minispire.engine.combat import legal_actions
from minispire.engine.rng import Rngs, agent_rng
from minispire.engine.run import new_run, run_step
from minispire.engine.state import EndTurn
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
MAX_BODY = 64_000
PUBLIC_PATHS = {"/login", "/static/login.css", "/api/login", "/api/logout"}
SECURITY_HEADERS = [
    ("Cache-Control", "no-store"),
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "SAMEORIGIN"),  # the page frames its boards
    ("Referrer-Policy", "same-origin"),
]


class BadRequest(ValueError):
    pass


@dataclass
class Response:
    status: HTTPStatus
    body: bytes = b""
    content_type: str = "text/plain; charset=utf-8"
    headers: list[tuple[str, str]] = field(default_factory=list)

    def all_headers(self) -> list[tuple[str, str]]:
        return [
            ("Content-Type", self.content_type),
            ("Content-Length", str(len(self.body))),
            *SECURITY_HEADERS,
            *self.headers,
        ]


def _json(obj, status: HTTPStatus = HTTPStatus.OK) -> Response:
    return Response(status, json.dumps(obj).encode(), "application/json")


def _error(status: HTTPStatus, message: str) -> Response:
    return _json({"error": message}, status)


def _redirect(location: str, cookie: str | None = None) -> Response:
    headers = [("Location", location)] + ([("Set-Cookie", cookie)] if cookie else [])
    return Response(HTTPStatus.SEE_OTHER, headers=headers)


def _static(name: str) -> Response:
    path = (STATIC_DIR / name).resolve()
    if STATIC_DIR not in path.parents or not path.is_file():
        return _error(HTTPStatus.NOT_FOUND, "no such file")
    return Response(
        HTTPStatus.OK, path.read_bytes(), CONTENT_TYPES.get(path.suffix, "application/octet-stream")
    )


def body_length(raw: str | None) -> int | None:
    """The request's Content-Length, or None when it is malformed, negative or over the cap."""
    try:
        n = int(raw or 0)
    except ValueError:
        return None
    return n if 0 <= n <= MAX_BODY else None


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
    (or the run does), and every intermediate record is returned; `auto="turn"` stops sooner, once
    the agent has ended its turn. The versus page drives its agent side a turn at a time this
    way. The agent is asked for a suggestion at every decision, replayed or not, so its rng
    stream matches the original game.
    """
    agent = AGENTS[agent_name]()
    rngs = Rngs.from_seed(seed)
    agent_stream = agent_rng(seed)
    run = new_run(data, rngs)
    taken = list(actions)
    out: list[dict] = []

    def snapshot() -> tuple[dict, int | None]:
        legal = legal_actions(data, run.combat)
        values = agent.action_values(data, run.combat, legal) if legal else None
        suggestion = (
            legal.index(agent.act(data, run.combat, legal, agent_stream)) if legal else None
        )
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
        run = run_step(data, run, legal[i], rngs)
        rec, suggestion = snapshot()
        if n == len(taken) - 1:
            out.append(rec)

    if auto in ("fight", "turn"):
        fight = run.fight_index
        while not run.done and run.fight_index == fight and len(taken) < MAX_ACTIONS:
            legal = legal_actions(data, run.combat)
            action = legal[suggestion]
            taken.append(suggestion)
            run = run_step(data, run, action, rngs)
            rec, suggestion = snapshot()
            out.append(rec)
            if auto == "turn" and isinstance(action, EndTurn):
                break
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
        fails closed: every request gets 503 instead of an open site, unless `BOARD_PUBLIC=1`
        says the site is meant to be open. A password, when set, wins over `BOARD_PUBLIC`."""
        password = os.environ.get("BOARD_PASSWORD") or None
        hosted = bool(os.environ.get("VERCEL"))
        public = os.environ.get("BOARD_PUBLIC") == "1"
        return cls(
            data=data,
            password=password,
            secure_cookies=hosted,
            misconfigured=hosted and password is None and not public,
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
            "player": {
                "max_hp": d.player.max_hp,
                "energy": d.player.energy,
                "relic_heal": d.player.relic_heal,
            },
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


def _authed(board: Board, cookie_header: str) -> bool:
    if board.password is None:
        return True
    try:
        jar = SimpleCookie(cookie_header)
    except CookieError:
        return False
    token = jar[auth.COOKIE].value if auth.COOKIE in jar else None
    return auth.token_valid(board.password, token)


def handle(board: Board, method: str, target: str, cookie: str, body: bytes) -> Response:
    """Route one request. `target` is the path with its query string; `body` is already read
    and within MAX_BODY."""
    url = urlparse(target)
    path = url.path
    if board.misconfigured:
        return Response(HTTPStatus.SERVICE_UNAVAILABLE, b"BOARD_PASSWORD is not set.")
    authed = _authed(board, cookie)
    if path not in PUBLIC_PATHS and not authed:
        if path.startswith("/api/"):
            return _error(HTTPStatus.UNAUTHORIZED, "sign in first")
        return _redirect("/login")
    try:
        if method == "GET":
            return _get(board, path, {k: v[0] for k, v in parse_qs(url.query).items()}, authed)
        if method == "POST":
            return _post(board, path, body)
    except BadRequest as e:
        return _error(HTTPStatus.BAD_REQUEST, str(e))
    return _error(HTTPStatus.METHOD_NOT_ALLOWED, "GET or POST only")


def _get(board: Board, path: str, q: dict[str, str], authed: bool) -> Response:
    if path == "/":
        return _static("home.html")
    if path in ("/play", "/versus"):
        return _static("index.html")
    if path == "/board":
        return _static("board.html")
    if path == "/login":
        return _redirect("/") if board.password is None or authed else _static("login.html")
    if path.startswith("/static/"):
        return _static(path[len("/static/") :])
    if path == "/api/logout":
        return _redirect("/login", auth.cookie_header("", board.secure_cookies, 0))
    if path == "/api/meta":
        return _json(board.meta())
    if path == "/api/replays":
        try:
            count = min(max(int(q.get("count", 50)), 1), MAX_PAGE)
        except ValueError:
            raise BadRequest("count must be an integer") from None
        return _json(board.summaries(_agent(q.get("agent")), _seed(q.get("start", 100_000)), count))
    if path == "/api/replay":
        return _json(replay_records(board.data, _agent(q.get("agent")), _seed(q.get("seed"))))
    return _error(HTTPStatus.NOT_FOUND, "no such route")


def _post(board: Board, path: str, raw: bytes) -> Response:
    if path == "/api/login":
        if board.password is None:
            return _redirect("/")
        attempt = parse_qs(raw.decode(errors="replace")).get("password", [""])[0]
        if not auth.password_matches(board.password, attempt):
            time.sleep(0.5)  # slows guessing; the real defence is a long password
            return _redirect("/login?error=1")
        return _redirect(
            "/", auth.cookie_header(auth.make_token(board.password), board.secure_cookies)
        )
    if path != "/api/live":
        return _error(HTTPStatus.NOT_FOUND, "no such route")
    try:
        body = json.loads(raw or b"{}")
    except json.JSONDecodeError:
        raise BadRequest("body must be JSON") from None
    if not isinstance(body, dict):
        raise BadRequest("body must be a JSON object")
    actions = body.get("actions", [])
    if not isinstance(actions, list) or len(actions) > MAX_ACTIONS:
        raise BadRequest("actions must be a list of indices")
    auto = body.get("auto")
    if auto not in (None, "fight", "turn"):
        raise BadRequest("auto must be 'fight', 'turn' or absent")
    taken, recs = live_records(
        board.data, _agent(body.get("agent")), _seed(body.get("seed")), actions, auto
    )
    return _json({"actions": taken, "records": recs})


def make_wsgi_app(board: Board):
    """WSGI adapter; the Vercel entry point exports this as `app`."""

    def app(environ, start_response):
        length = body_length(environ.get("CONTENT_LENGTH"))
        if length is None:
            res = _error(HTTPStatus.BAD_REQUEST, "bad Content-Length")
        else:
            body = environ["wsgi.input"].read(length) if length else b""
            query = environ.get("QUERY_STRING", "")
            target = environ.get("PATH_INFO", "/") + (f"?{query}" if query else "")
            res = handle(
                board, environ["REQUEST_METHOD"], target, environ.get("HTTP_COOKIE", ""), body
            )
        start_response(f"{res.status.value} {res.status.phrase}", res.all_headers())
        return [res.body]

    return app


def make_handler(board: Board) -> type[BaseHTTPRequestHandler]:
    """http.server adapter for local use and tests."""

    class Handler(BaseHTTPRequestHandler):
        timeout = 10  # seconds a client may stall a request socket

        def log_message(self, fmt, *args):  # quiet
            pass

        def _serve(self, method: str) -> None:
            length = body_length(self.headers.get("Content-Length"))
            if length is None:
                res = _error(HTTPStatus.BAD_REQUEST, "bad Content-Length")
            else:
                body = self.rfile.read(length) if length else b""
                res = handle(board, method, self.path, self.headers.get("Cookie", ""), body)
            self.send_response(res.status)
            for k, v in res.all_headers():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(res.body)

        def do_GET(self):
            self._serve("GET")

        def do_POST(self):
            self._serve("POST")

    return Handler


def make_server(board: Board, host: str = "127.0.0.1", port: int = 8765) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), make_handler(board))
