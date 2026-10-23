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
from minispire.engine.combat import legal_actions
from minispire.engine.run import new_run, run_step
from minispire.engine.state import Action, EndTurn, RunState

EVAL_SEED_START = 100_000
EVAL_SEED_COUNT = 1_000


def eval_seeds(n: int = EVAL_SEED_COUNT, start: int = EVAL_SEED_START) -> range:
    return range(start, start + n)


def action_label(s, a: Action) -> str:
    if isinstance(a, EndTurn):
        return "end"
    card = s.player.hand[a.hand_index]
    return card if a.target is None else f"{card}->{a.target}"


def play_run(
    data: GameData, agent: Agent, seed: int, log: IO[str] | None = None
) -> RunState:
    # The engine and the agent draw from separate streams so that a random agent's
    # choices never perturb the encounters and draws another agent sees for this seed.
    rng = np.random.default_rng(seed)
    agent_rng = np.random.default_rng([seed, 1])
    run = new_run(data, rng)
    while not run.done:
        legal = legal_actions(data, run.combat)
        values = agent.action_values(data, run.combat, legal)
        action = agent.act(data, run.combat, legal, agent_rng)
        if log is not None:
            log.write(
                json.dumps(
                    {
                        "seed": seed,
                        "agent": agent.name,
                        "fight": run.fight_index,
                        "encounter": run.encounters[run.fight_index],
                        "turn": run.combat.turn,
                        "state": asdict(run.combat),
                        "legal": [action_label(run.combat, a) for a in legal],
                        "values": values,
                        "chosen": legal.index(action),
                    }
                )
                + "\n"
            )
        run = run_step(data, run, action, rng)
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
    data: GameData, agent: Agent, seeds: Iterable[int], log_path: Path | None = None
) -> list[dict]:
    rows = []
    log = log_path.open("w") if log_path else None
    try:
        for seed in seeds:
            run = play_run(data, agent, seed, log)
            rows.append(summarize(run, seed, agent.name, len(data.fights)))
    finally:
        if log:
            log.close()
    return rows


def write_csv(rows: list[dict], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)


def report(rows: list[dict]) -> str:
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
