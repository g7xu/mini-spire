"""Seeded runs for one agent → one CSV row per run, optionally one JSONL line per decision."""

from __future__ import annotations

import csv
import json
from collections.abc import Iterable
from dataclasses import asdict
from pathlib import Path
from typing import IO

import numpy as np

from minispire.agents.base import Agent
from minispire.data import GameData
from minispire.engine.combat import incoming_damage, legal_actions
from minispire.engine.rng import Rngs, agent_rng
from minispire.engine.run import new_run, run_step
from minispire.engine.state import Action, EndTurn, RunState
from minispire.env import public_run

EVAL_SEED_START = 100_000
EVAL_SEED_COUNT = 1_000
SEARCH_COUNTERS = (
    "decisions",
    "model_steps",
    "draw_replays",
    "expanded_states",
    "cache_hits",
    "chance_outcomes",
    "search_simulations",
    "search_seconds",
)


def action_label(s, a: Action) -> str:
    if isinstance(a, EndTurn):
        return "end"
    card = s.player.hand[a.hand_index]
    return card if a.target is None else f"{card}->{a.target}"


def decision_record(
    data: GameData,
    run: RunState,
    agent_name: str,
    seed: int,
    legal: list[Action],
    values: list[float] | None,
    chosen: int | None,
) -> dict:
    """One JSON-ready snapshot of a decision point. The board renders exactly this shape; a
    finished run gets one last record with no legal actions."""
    s = run.combat
    fight = min(run.fight_index, len(run.encounters) - 1)
    return {
        "seed": seed,
        "agent": agent_name,
        "fight": fight,
        "encounter": run.encounters[fight],
        "turn": s.turn,
        "state": asdict(s),
        "legal": [action_label(s, a) for a in legal],
        "actions": [
            {"end": True}
            if isinstance(a, EndTurn)
            else {"hand_index": a.hand_index, "target": a.target}
            for a in legal
        ],
        "values": values,
        "chosen": chosen,
        "incoming": incoming_damage(data, s) if not s.done else 0,
        "done": run.done,
        "won": run.won,
        "results": [asdict(r) for r in run.results],
    }


def play_run(
    data: GameData,
    agent: Agent,
    seed: int,
    log: IO[str] | None = None,
    max_steps: int | None = None,
) -> RunState:
    # The engine's streams (setup, draw, ai) and the agent's are separate, so an agent's own
    # randomness never moves the engine's, and no choice changes the run's setup.
    rngs = Rngs.from_seed(seed)
    agent_stream = agent_rng(seed)
    run = new_run(data, rngs)
    steps = 0
    while not run.done:
        if max_steps is not None and steps >= max_steps:
            raise RuntimeError(
                f"evaluation seed={seed} truncated at {max_steps} actions; no loss was recorded"
            )
        legal = legal_actions(data, run.combat)
        visible = public_run(run)
        action = agent.act_run(data, visible, legal, agent_stream)
        if log is not None:
            values = agent.action_values_run(data, visible, legal)
            rec = decision_record(data, run, agent.name, seed, legal, values, legal.index(action))
            log.write(json.dumps(rec) + "\n")
        run = run_step(data, run, action, rngs)
        steps += 1
    if log is not None:
        log.write(json.dumps(decision_record(data, run, agent.name, seed, [], None, None)) + "\n")
    return run


def summarize(run: RunState, seed: int, agent_name: str, n_fights: int) -> dict:
    row: dict = {
        "seed": seed,
        "agent": agent_name,
        "cleared": int(run.won),
        "final_hp": max(run.combat.player.hp, 0),
        "fights_won": len(run.results) - (0 if run.won else 1),
    }
    for i in range(n_fights):
        r = run.results[i] if i < len(run.results) else None
        row[f"encounter_{i + 1}"] = run.encounters[i]
        row[f"hp_lost_{i + 1}"] = r.hp_lost if r else ""
        row[f"turns_{i + 1}"] = r.turns if r else ""
    return row


def evaluate(
    data: GameData,
    agent: Agent,
    seeds: Iterable[int],
    log_path: Path | None = None,
    max_steps: int | None = None,
    progress_every: int = 0,
) -> list[dict]:
    rows = []
    if log_path:
        log_path.parent.mkdir(parents=True, exist_ok=True)
    log = log_path.open("w") if log_path else None
    try:
        for seed in seeds:
            before = {key: getattr(agent, key) for key in SEARCH_COUNTERS if hasattr(agent, key)}
            run = play_run(data, agent, seed, log, max_steps=max_steps)
            row = summarize(run, seed, agent.name, len(data.fights))
            row.update({key: getattr(agent, key) - value for key, value in before.items()})
            rows.append(row)
            if progress_every and len(rows) % progress_every == 0:
                print(f"{agent.name}: completed={len(rows)} last_seed={seed}", flush=True)
    finally:
        if log:
            log.close()
    return rows


def write_csv(rows: list[dict], path: Path) -> None:
    if not rows:
        raise ValueError("cannot write empty evaluation")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)


def report(rows: list[dict]) -> str:
    if not rows:
        raise ValueError("cannot report empty evaluation")
    n = len(rows)
    cleared = sum(r["cleared"] for r in rows)
    final_hp = np.mean([r["final_hp"] for r in rows if r["cleared"]]) if cleared else float("nan")
    lines = [
        f"{rows[0]['agent']}: {n} runs",
        f"  clear rate      {cleared / n:.3f}",
        f"  final HP (wins) {final_hp:.1f}",
    ]
    i = 1
    while f"hp_lost_{i}" in rows[0]:
        lost = [r[f"hp_lost_{i}"] for r in rows if r[f"hp_lost_{i}"] != ""]
        turns = [r[f"turns_{i}"] for r in rows if r[f"turns_{i}"] != ""]
        lines.append(
            f"  fight {i}: reached {len(lost)}, HP lost {np.mean(lost):.1f}, turns {np.mean(turns):.1f}"
        )
        i += 1
    return "\n".join(lines)
