# mini-spire

A simplified *Slay the Spire 2* run and a set of agents (random, greedy, DQN) for Stanford CS 238 / AA 228, Autumn 2026.

Mini-Spire keeps the full fight rules but shrinks the run: the Ironclad with its 10-card starting deck, three Overgrowth fights (two from the 4 weak encounters, the last from the 12 normal ones: Ruby Raiders, Fogmog, Swarm of Slimes and the rest), Burning Blood's 6 HP heal between fights, and no cards, shops, potions, or boss. The question is whether an agent can clear the three fights more often, and with more HP left, than a random player and a greedy rule-based player.

## Install

Needs [uv](https://docs.astral.sh/uv/) and Python 3.12+.

```bash
uv sync && uv run pytest -q
```

## Usage

Evaluate an agent over the 1,000 fixed evaluation seeds; writes `runs/<agent>.csv`:

```bash
uv run python scripts/run_eval.py --agent greedy --n 1000
```

Open the board (replay logged runs by seed, or play live with the agent's pick marked), then
visit http://127.0.0.1:8765:

```bash
uv run python scripts/serve_board.py
```

Play against an agent on the same seed, or watch two agents, side by side with a turn-by-turn
comparison: http://127.0.0.1:8765/versus

Play a run in the terminal instead:

```bash
uv run python scripts/play.py --agent greedy --seed 0
```

## Docs

- [Design](docs/design.md): architecture, rules and their sources, assumptions to verify, seed policy, log format
- [Project proposal](docs/proposal.md)

## Authors

Shou-Yi (Ray) Hung, Guoxuan (Jason) Xu, Yueer Zhou.
