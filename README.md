# mini-spire

A simplified *Slay the Spire 2* run and seven agents that play it, for Stanford AA228/CS238, Autumn 2026.

Mini-Spire keeps the full fight rules but shrinks the run: the Ironclad with its 10-card starting deck, three Overgrowth fights (two from the 4 weak encounters, the last from the 12 normal ones: Ruby Raiders, Fogmog, Swarm of Slimes and the rest), Burning Blood's 6 HP heal between fights, and no cards, shops, potions, or boss. The question is how well different decision-making agents (random, greedy, turn DFS, forward search, MCTS, DQN, REINFORCE) clear the three fights.

On 1,000 held-out runs the greedy rule clears 56.8%, and an exhaustive search of the current turn clears 99.6% in about a tenth of a second per run. A DQN reaches 76.8% across three training seeds; forward search and MCTS cost far more time for less. [Algorithms and results](docs/algorithms.md) has the full table.

Watch the agents or play against one at **[minispire.g7xu.dev](https://minispire.g7xu.dev/)**.

## Install

Needs [uv](https://docs.astral.sh/uv/) and Python 3.12+.

```bash
uv sync && uv run pytest -q
```

DQN and REINFORCE include trained policies for the board and CLI, with NumPy inference.
Training or loading a `.pt` checkpoint requires `uv sync --extra rl`.
The bundled policies are DQN seed 2 (episode 3,500) and REINFORCE seed 1 (episode 5,000),
chosen by mean validation utility. `--checkpoint` or `MINISPIRE_DQN_CHECKPOINT` /
`MINISPIRE_REINFORCE_CHECKPOINT` can select another model.

## Usage

Evaluate an agent over the 1,000 fixed evaluation seeds; writes `runs/<agent>.csv`:

```bash
uv run python scripts/run_eval.py --agent greedy --n 1000
```

Open the board, then
visit http://127.0.0.1:8765:

```bash
uv run python scripts/serve_board.py
```

The page has three tabs: watch an agent play a seed, play a run yourself, or play against an
agent (or watch two agents) on the same seed side by side, each with a turn-by-turn comparison.

Play a run in the terminal instead:

```bash
uv run python scripts/play.py --agent greedy --seed 0
```

## Docs

- [Design](docs/design.md): architecture, rules and their sources, assumptions to verify, seed policy, log format
- [Project proposal](docs/proposal.md)
- [Algorithms and results](docs/algorithms.md): implemented methods, experiment settings and result locations

## Authors

Shou-Yi (Ray) Hung, Guoxuan (Jason) Xu, Yueer Zhou.
