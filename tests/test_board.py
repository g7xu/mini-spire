import http.client
import json
import re
import threading
from urllib.parse import urlencode

import pytest

from minispire.agents import GreedyAgent
from minispire.board import auth
from minispire.board.server import Board, make_server
from minispire.evaluate import play_run


def serve(board):
    srv = make_server(board, port=0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


@pytest.fixture(scope="module")
def server(data):
    srv = serve(Board(data=data))
    yield srv
    srv.shutdown()


@pytest.fixture(scope="module")
def locked(data):
    srv = serve(Board(data=data, password="correct horse"))
    yield srv
    srv.shutdown()


def request(server, method, path, body=None, headers=None):
    conn = http.client.HTTPConnection(*server.server_address)
    conn.request(method, path, body=body, headers=headers or {})
    res = conn.getresponse()
    payload = res.read()
    conn.close()
    return res, payload


def call(server, method, path, body=None, cookie=None):
    headers = {"Cookie": cookie} if cookie else {}
    res, payload = request(
        server, method, path, json.dumps(body) if body is not None else None, headers
    )
    return res.status, json.loads(payload) if payload else None


def test_index_page_and_static(server):
    res, body = request(server, "GET", "/play")
    assert res.status == 200 and b"Mini-Spire board" in body
    res, body = request(server, "GET", "/")
    assert res.status == 200 and b"home.js" in body and b'href="/play#versus"' in body
    for name in ("home.js", "home.css"):
        assert request(server, "GET", f"/static/{name}")[0].status == 200
    assert request(server, "GET", "/static/../server.py")[0].status == 404


def test_static_art_covers_the_roster(server, data):
    """Every enemy has a sprite and a size and every card has art, so a new YAML entry
    cannot reach the board as a blank figure."""
    res, body = request(server, "GET", "/static/art.js")
    assert res.status == 200 and res.getheader("Content-Type").startswith("text/javascript")
    src = body.decode()

    def block(name):
        start = src.index(f"const {name} = {{")
        return src[start : src.index("};", start)]

    for kind in data.enemies:
        assert re.search(rf"\b{kind}\b", block("SPRITES")), kind
        assert re.search(rf"\b{kind}:", block("HEIGHT")), kind
    for cid in data.cards:
        assert re.search(rf"\b{cid}:", block("CARD_ART")), cid
    assert request(server, "GET", "/static/fx.js")[0].status == 200


def test_meta(server):
    status, meta = call(server, "GET", "/api/meta")
    assert status == 200
    assert {"strike", "defend", "bash", "slimed", "dazed"} == set(meta["cards"])
    assert len(meta["enemies"]) == 21 and len(meta["encounters"]) == 16
    assert meta["fights"] == 3 and meta["auth"] is False
    assert "greedy" in meta["agents"]
    assert meta["player"]["relic_heal"] == 6


def test_replay_summaries_match_the_engine(server, data):
    status, seeds = call(server, "GET", "/api/replays?agent=greedy&start=100000&count=3")
    assert status == 200
    assert [s["seed"] for s in seeds] == [100000, 100001, 100002]
    for s in seeds:
        assert s["cleared"] == int(play_run(data, GreedyAgent(), s["seed"]).won)


def test_replay_records(server):
    status, recs = call(server, "GET", "/api/replay?agent=greedy&seed=100001")
    assert status == 200
    assert all(r["seed"] == 100001 for r in recs)
    assert recs[0]["turn"] == 1 and recs[0]["fight"] == 0
    assert len(recs[0]["legal"]) == len(recs[0]["actions"])
    last = recs[-1]
    assert last["done"] and last["legal"] == [] and last["chosen"] is None
    for bad in ("agent=nobody&seed=1", "agent=greedy&seed=x", "agent=greedy&seed=-1"):
        assert call(server, "GET", f"/api/replay?{bad}")[0] == 400


def test_live_replays_moves_from_the_seed(server):
    status, res = call(server, "POST", "/api/live", {"seed": 3, "agent": "greedy", "actions": []})
    assert status == 200 and len(res["records"]) == 1
    rec = res["records"][0]
    actions = []
    while not rec["done"]:
        actions.append(rec["suggestion"])
        status, res = call(
            server, "POST", "/api/live", {"seed": 3, "agent": "greedy", "actions": actions}
        )
        assert status == 200 and res["actions"] == actions
        rec = res["records"][-1]
        assert len(actions) < 500
    # Following the agent's suggestions reproduces the logged greedy run exactly.
    status, logged = call(server, "GET", "/api/replay?agent=greedy&seed=3")
    assert [r["chosen"] for r in logged[:-1]] == actions
    assert rec["state"] == logged[-1]["state"]


def test_live_auto_finishes_the_fight(server):
    status, res = call(
        server, "POST", "/api/live", {"seed": 3, "agent": "greedy", "actions": [], "auto": "fight"}
    )
    assert status == 200
    recs = res["records"]
    assert recs[0]["fight"] == 0 and len(res["actions"]) == len(recs) - 1
    assert recs[-1]["fight"] == 1 or recs[-1]["done"]


def test_live_auto_plays_one_turn(server):
    status, res = call(
        server, "POST", "/api/live", {"seed": 3, "agent": "greedy", "actions": [], "auto": "turn"}
    )
    assert status == 200
    recs = res["records"]
    # The opening decision, then each play up to and including the agent's End turn.
    assert len(res["actions"]) == len(recs) - 1
    assert recs[-2]["actions"][res["actions"][-1]] == {"end": True}
    assert all(not r["actions"][a].get("end") for r, a in zip(recs[:-2], res["actions"][:-1]))
    assert recs[-1]["turn"] == 2 and recs[-1]["fight"] == 0


def test_page_and_its_framed_board(server):
    res, body = request(server, "GET", "/play")
    assert res.status == 200 and b'data-mode="versus"' in body and b"shell.js" in body
    assert request(server, "GET", "/versus")[1] == body
    res, body = request(server, "GET", "/board?embed=1&side=left&control=human")
    assert res.status == 200 and b"app.js" in body
    assert res.getheader("X-Frame-Options") == "SAMEORIGIN"


def test_live_rejects_bad_input(server):
    for body in (
        {"seed": 1, "agent": "nope", "actions": []},
        {"seed": 1, "agent": "random", "actions": [99]},
        {"seed": 1, "agent": "random", "actions": "0"},
        {"seed": 1, "agent": "random", "actions": [], "auto": "forever"},
    ):
        assert call(server, "POST", "/api/live", body)[0] == 400


def test_locked_board_requires_the_password(locked):
    assert call(locked, "GET", "/api/meta")[0] == 401
    res, _ = request(locked, "GET", "/")
    assert res.status == 303 and res.getheader("Location") == "/login"
    res, body = request(locked, "GET", "/login")
    assert res.status == 200 and b"Team password" in body

    form = {"Content-Type": "application/x-www-form-urlencoded"}
    res, _ = request(locked, "POST", "/api/login", urlencode({"password": "wrong"}), form)
    assert res.status == 303 and res.getheader("Location") == "/login?error=1"
    assert res.getheader("Set-Cookie") is None

    res, _ = request(locked, "POST", "/api/login", urlencode({"password": "correct horse"}), form)
    assert res.status == 303 and res.getheader("Location") == "/"
    cookie = res.getheader("Set-Cookie").split(";")[0]
    assert "HttpOnly" in res.getheader("Set-Cookie")
    status, meta = call(locked, "GET", "/api/meta", cookie=cookie)
    assert status == 200 and meta["auth"] is True

    forged = f"{auth.COOKIE}=9999999999.{'0' * 64}"
    assert call(locked, "GET", "/api/meta", cookie=forged)[0] == 401


def test_tokens_expire_and_bind_to_the_password():
    token = auth.make_token("pw", now=1000)
    assert auth.token_valid("pw", token, now=1001)
    assert not auth.token_valid("pw", token, now=1000 + auth.LIFETIME + 1)
    assert not auth.token_valid("other", token, now=1001)
    assert not auth.token_valid("pw", "garbage", now=1001)


def test_hosted_without_a_password_fails_closed(data, monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("BOARD_PASSWORD", raising=False)
    srv = serve(Board.from_env(data))
    try:
        assert request(srv, "GET", "/")[0].status == 503
        assert request(srv, "GET", "/api/meta")[0].status == 503
    finally:
        srv.shutdown()


def test_hosted_is_open_only_when_declared_public(data, monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("BOARD_PASSWORD", raising=False)
    monkeypatch.setenv("BOARD_PUBLIC", "1")
    srv = serve(Board.from_env(data))
    try:
        assert request(srv, "GET", "/")[0].status == 200
        status, meta = call(srv, "GET", "/api/meta")
        assert status == 200 and meta["auth"] is False
    finally:
        srv.shutdown()
    # Any other value is not a declaration, and a password still turns the login on.
    monkeypatch.setenv("BOARD_PUBLIC", "true")
    assert Board.from_env(data).misconfigured
    monkeypatch.setenv("BOARD_PUBLIC", "1")
    monkeypatch.setenv("BOARD_PASSWORD", "pw")
    locked = Board.from_env(data)
    assert locked.password == "pw" and not locked.misconfigured


def test_bad_content_length_is_rejected_before_reading(server):
    for value in ("-1", "abc", str(10**6)):
        res, _ = request(server, "POST", "/api/live", headers={"Content-Length": value})
        assert res.status == 400


def test_wsgi_app_routes_like_the_server(data):
    import io

    from minispire.board.server import make_wsgi_app

    app = make_wsgi_app(Board(data=data, password="pw"))
    seen = {}

    def start_response(status, headers):
        seen["status"], seen["headers"] = status, dict(headers)

    env = {"REQUEST_METHOD": "GET", "PATH_INFO": "/static/app.js", "wsgi.input": io.BytesIO()}
    app(env, start_response)
    assert seen["status"].startswith("303") and seen["headers"]["Location"] == "/login"

    form = b"password=pw"
    env = {
        "REQUEST_METHOD": "POST",
        "PATH_INFO": "/api/login",
        "CONTENT_LENGTH": str(len(form)),
        "wsgi.input": io.BytesIO(form),
    }
    app(env, start_response)
    cookie = seen["headers"]["Set-Cookie"].split(";")[0]

    env = {
        "REQUEST_METHOD": "GET",
        "PATH_INFO": "/api/replays",
        "QUERY_STRING": "agent=greedy&count=2",
        "HTTP_COOKIE": cookie,
        "wsgi.input": io.BytesIO(),
    }
    body = b"".join(app(env, start_response))
    assert seen["status"].startswith("200")
    assert [s["seed"] for s in json.loads(body)] == [100000, 100001]
