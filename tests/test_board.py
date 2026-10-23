import http.client
import json
import threading

import pytest

from minispire.agents import GreedyAgent
from minispire.board.server import Board, make_server
from minispire.evaluate import evaluate, summarize, write_csv


@pytest.fixture(scope="module")
def runs_dir(tmp_path_factory):
    from minispire.data import load_data

    data = load_data()
    d = tmp_path_factory.mktemp("runs")
    rows = evaluate(data, GreedyAgent(), [100000, 100001], log_path=d / "greedy.jsonl")
    write_csv(rows, d / "greedy.csv")
    return d


@pytest.fixture(scope="module")
def server(data, runs_dir):
    srv = make_server(Board(data=data, runs_dir=runs_dir), port=0)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    yield srv
    srv.shutdown()


def call(server, method, path, body=None):
    conn = http.client.HTTPConnection(*server.server_address)
    conn.request(method, path, body=json.dumps(body) if body is not None else None)
    res = conn.getresponse()
    payload = json.loads(res.read())
    conn.close()
    return res.status, payload


def test_index_page_and_static(server):
    conn = http.client.HTTPConnection(*server.server_address)
    conn.request("GET", "/")
    res = conn.getresponse()
    assert res.status == 200 and b"Mini-Spire board" in res.read()
    conn.request("GET", "/static/../server.py")
    assert conn.getresponse().status == 404


def test_meta(server):
    status, meta = call(server, "GET", "/api/meta")
    assert status == 200
    assert {"strike", "defend", "bash", "slimed", "dazed"} == set(meta["cards"])
    assert len(meta["enemies"]) == 21 and len(meta["encounters"]) == 16
    assert meta["fights"] == 3
    assert "greedy" in meta["agents"]


def test_replays_and_replay(server):
    status, replays = call(server, "GET", "/api/replays")
    assert status == 200
    assert [r["agent"] for r in replays] == ["greedy"]
    seeds = replays[0]["seeds"]
    assert [s["seed"] for s in seeds] == [100000, 100001]
    assert seeds[0]["cleared"] == 1

    status, recs = call(server, "GET", "/api/replay?agent=greedy&seed=100001")
    assert status == 200
    assert all(r["seed"] == 100001 for r in recs)
    assert recs[0]["turn"] == 1 and recs[0]["fight"] == 0
    assert len(recs[0]["legal"]) == len(recs[0]["actions"])
    last = recs[-1]
    assert last["done"] and last["legal"] == [] and last["chosen"] is None
    assert len(last["results"]) == 3

    assert call(server, "GET", "/api/replay?agent=greedy&seed=5")[0] == 404
    assert call(server, "GET", "/api/replay?agent=nobody&seed=100000")[0] == 404
    assert call(server, "GET", "/api/replay?agent=..%2F..%2Fgreedy&seed=100000")[0] == 404


def test_live_session_plays_to_the_end(server):
    status, payload = call(server, "POST", "/api/live/new", {"seed": 3, "agent": "greedy"})
    assert status == 200
    sid, rec = payload["session"], payload["record"]
    assert rec["suggestion"] is not None and rec["incoming"] >= 0
    steps = 0
    while not rec["done"]:
        status, payload = call(
            server, "POST", "/api/live/step", {"session": sid, "action": rec["suggestion"]}
        )
        assert status == 200
        rec = payload["record"]
        steps += 1
        assert steps < 500
    assert rec["done"] and rec["legal"] == []
    assert len(rec["results"]) == 3 if rec["won"] else 1 <= len(rec["results"]) <= 3

    assert call(server, "POST", "/api/live/step", {"session": sid, "action": 0})[0] == 400


def test_live_rejects_bad_input(server):
    assert call(server, "POST", "/api/live/new", {"seed": 1, "agent": "nope"})[0] == 400
    _, payload = call(server, "POST", "/api/live/new", {"seed": 1, "agent": "random"})
    assert (
        call(server, "POST", "/api/live/step", {"session": payload["session"], "action": 99})[0]
        == 400
    )
    assert call(server, "POST", "/api/live/step", {"session": "zzz", "action": 0})[0] == 404


def test_summarize_matches_terminal_record(data):
    from minispire.evaluate import play_run

    run = play_run(data, GreedyAgent(), 100000)
    row = summarize(run, 100000, "greedy", 3)
    assert row["cleared"] == int(run.won)
