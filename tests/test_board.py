import http.client
import json
import re
import threading

import pytest

from minispire.agents import GreedyAgent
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


def request(server, method, path, body=None, headers=None):
    conn = http.client.HTTPConnection(*server.server_address)
    conn.request(method, path, body=body, headers=headers or {})
    res = conn.getresponse()
    payload = res.read()
    conn.close()
    return res, payload


def call(server, method, path, body=None):
    res, payload = request(server, method, path, json.dumps(body) if body is not None else None)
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
    assert meta["fights"] == 3
    assert {"greedy", "turn_dfs", "dqn", "reinforce"}.issubset(meta["agents"])
    assert set(meta["agents"]) <= {
        "random",
        "greedy",
        "turn_dfs",
        "dqn",
        "reinforce",
    }
    assert meta["player"]["relic_heal"] == 6


@pytest.mark.parametrize("agent", ["mcts", "forward_search"])
def test_expensive_search_agents_are_not_exposed(server, agent):
    assert call(server, "GET", f"/api/replays?agent={agent}&count=100")[0] == 400
    assert call(server, "GET", f"/api/replay?agent={agent}&seed=100000")[0] == 400
    assert call(server, "POST", "/api/live", {"agent": agent, "seed": 100000})[0] == 400


@pytest.mark.parametrize("agent", ["dqn", "reinforce"])
def test_bundled_agents_are_available_through_the_api(server, agent):
    assert call(server, "GET", f"/api/replays?agent={agent}&start=100000&count=2")[0] == 200
    status, replay = call(server, "GET", f"/api/replay?agent={agent}&seed=100000")
    assert status == 200 and replay[-1]["done"]
    status, live = call(server, "POST", "/api/live", {"agent": agent, "seed": 100000})
    assert status == 200 and live["records"][0]["suggestion"] == replay[0]["chosen"]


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


def test_no_route_asks_for_a_password(server):
    """Nothing gates the site: the paths a login would use are not routes."""
    for path in ("/login", "/api/logout", "/static/login.html"):
        assert request(server, "GET", path)[0].status == 404
    res, _ = request(server, "POST", "/api/login", "password=x")
    assert res.status == 404
    assert "auth" not in call(server, "GET", "/api/meta")[1]


def test_bad_content_length_is_rejected_before_reading(server):
    for value in ("-1", "abc", str(10**6)):
        res, _ = request(server, "POST", "/api/live", headers={"Content-Length": value})
        assert res.status == 400


def test_wsgi_app_routes_like_the_server(data):
    import io

    from minispire.board.server import make_wsgi_app

    app = make_wsgi_app(Board(data=data))
    seen = {}

    def start_response(status, headers):
        seen["status"], seen["headers"] = status, dict(headers)

    env = {"REQUEST_METHOD": "GET", "PATH_INFO": "/static/app.js", "wsgi.input": io.BytesIO()}
    app(env, start_response)
    assert seen["status"].startswith("200")
    assert seen["headers"]["Content-Type"].startswith("text/javascript")

    env = {
        "REQUEST_METHOD": "GET",
        "PATH_INFO": "/api/replays",
        "QUERY_STRING": "agent=greedy&count=2",
        "wsgi.input": io.BytesIO(),
    }
    body = b"".join(app(env, start_response))
    assert seen["status"].startswith("200")
    assert [s["seed"] for s in json.loads(body)] == [100000, 100001]


def test_only_successful_gets_are_cacheable(server):
    for path in (
        "/",
        "/play",
        "/board?embed=1&side=play&control=human",
        "/static/favicon.svg",
        "/api/meta",
        "/api/replay?agent=greedy&seed=100000",
    ):
        res, _ = request(server, "GET", path)
        assert res.status == 200 and "s-maxage" in res.getheader("Cache-Control"), path
    assert (
        request(server, "GET", "/static/favicon.svg")[0].getheader("Content-Type")
        == "image/svg+xml"
    )
    for method, path, body in (
        ("POST", "/api/live", json.dumps({"agent": "greedy", "seed": 0, "actions": []})),
        ("GET", "/static/nope.js", None),
        ("GET", "/api/replay?agent=nobody&seed=0", None),
    ):
        assert request(server, method, path, body)[0].getheader("Cache-Control") == "no-store", path


def test_board_enters_embed_mode_before_its_sidebar(server):
    """The embed check must precede the markup it hides, or the sidebar paints for a moment."""
    _, body = request(server, "GET", "/board?embed=1&side=play&control=human")
    assert 0 < body.index(b'classList.add("embed")') < body.index(b'<main class="app">')


def test_board_turn_search_plays_the_selected_weight(server, data):
    from minispire.agents import TurnDFSAgent
    from minispire.board.server import DFS_DAMAGE_WEIGHT, board_agent, replay_records

    assert board_agent("turn_dfs").damage_weight == DFS_DAMAGE_WEIGHT == 1.2
    _, summary = call(server, "GET", "/api/replays?agent=turn_dfs&start=100000&count=1")
    expected = play_run(data, TurnDFSAgent(damage_weight=1.2), 100000)
    assert summary[0]["final_hp"] == max(expected.combat.player.hp, 0)
    assert replay_records(data, "turn_dfs", 100000)[-1]["done"]


def test_landing_page_results_name_real_agents(server):
    from minispire.agents import AGENTS

    status, results = call(server, "GET", "/static/results.json")
    assert status == 200
    assert [a["id"] for a in results["agents"]] == [
        "random",
        "greedy",
        "turn_dfs",
        "forward_search",
        "mcts",
        "dqn",
        "reinforce",
    ]
    assert {a["id"] for a in results["agents"]} == set(AGENTS)
    assert all(0 <= a["clear"] <= 100 and a["seconds"] > 0 for a in results["agents"])


def test_landing_page_links_a_paper_the_browser_can_open(server):
    _, home = request(server, "GET", "/")
    assert b'href="/static/paper.pdf"' in home
    res, body = request(server, "GET", "/static/paper.pdf")
    assert res.status == 200 and res.getheader("Content-Type") == "application/pdf"
    assert body.startswith(b"%PDF-")
