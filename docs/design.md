# Design

How Mini-Spire is put together, what the rules are and where each number came from, and the
decisions later work (DQN, the board, the real-game bridge) has to respect.

## Architecture

```
data/*.yaml ──► minispire.data (load + validate) ──► GameData
                                                       │
            ┌──────────────────────────────────────────┤
            ▼                                          ▼
  minispire.engine                            minispire.agents
  state   frozen dataclasses                  Agent.act(data, state, legal, rng)
  cards   card effects, damage formula        random, greedy, (dqn later)
  enemies intent rules, intent damage                  │
  combat  new_combat / legal_actions / step            │
  run     new_run / run_step (3 fights, heal)          │
            │                                          │
            └──────────────► minispire.evaluate ◄──────┘
                             seeded runs → CSV rows + JSONL decisions
                                        │
                   scripts/run_eval.py  scripts/play.py  minispire.board (replay + live)
```

Three rules hold everything apart:

1. **The engine has no numbers.** Every HP, damage, cost and pattern is in `data/`, each with a
   `source:` line. Changing a value is a YAML edit and a test, never a code change.
2. **The engine has no rewards.** Reward shaping belongs to the future `env.py` wrapper so it can
   be tuned without touching the rules, and so random and greedy call the engine directly.
3. **`step` is pure and takes `rng`.** `step(data, state, action, rng) -> state` returns a new
   frozen state. Nothing reads global randomness. This is what makes "1,000 seeded runs" mean
   the same thing for every agent, and makes undo and what-if trivial for the board.

## State and actions

`CombatState(player, enemies, turn)`:

- `Player`: `hp, max_hp, block, strength, vulnerable, energy, hand, draw, discard, shrink_from`.
  `hand`, `draw` and `discard` are **sorted tuples**: multisets. The draw pile has no order in the
  state at all; drawing samples uniformly at draw time. Two states with the same cards in the
  same piles compare equal, and the hidden draw order cannot leak into an observation.
- `Enemy`: `hp, max_hp, block, strength, vulnerable, kind, intent, history`. `history` is the
  tuple of moves already taken this fight; the intent rule is a function of it, so the enemy's
  pattern state is never stored separately.
- Actions: `PlayCard(hand_index, target)` (target is `None` for skills) and `EndTurn()`.
  `legal_actions` enumerates them; `step` raises `ValueError` on an illegal one.

`RunState(encounters, combat, fight_index, hp_at_fight_start, results, done, won)` wraps a
combat and the carry-over. `results` is one `FightResult(encounter, hp_lost, turns)` per
finished fight.

## Rules

Values are base Ascension 0. All from slaythespire.wiki.gg, checked 2026-10-23; URLs in `data/`.

| Rule | Value |
|---|---|
| Ironclad | 80 HP, 3 energy/turn, draw 5/turn, deck 5 Strike 4 Defend 1 Bash |
| Burning Blood | +6 HP after each won fight, capped at max HP (applied after the last fight too) |
| Strike / Defend / Bash | 1: 6 dmg / 1: 5 block / 2: 8 dmg + 2 Vulnerable |
| Vulnerable | attacks against the target ×1.5 |
| Shrink | player attacks ×0.7, no stacking, gone when the applier dies |
| Damage | `floor((base + strength) × shrink × vulnerable)`, one floor at the end, per hit |
| Block | absorbs before HP, per hit for multi-hit attacks |
| Turn | discard hand → enemies act in order → end-of-round ticks → turn+1 → player block 0, energy 3, draw 5 |
| Draw | sample from draw pile; when empty, discard becomes the draw pile mid-draw |
| Run | fight pools from `encounters.yaml`, sampled without replacement within a pool; enemy HP uniform on its range |

### Assumptions to verify against the decompiled source

The wiki is silent on these. Each is implemented one way and tested, so changing one is a
one-line edit plus a test update.

| Assumption | Where | Why it matters |
|---|---|---|
| Enemy block clears at the start of that enemy's action, so it survives the player's turn | `combat._end_turn` | Nibbit's Hesitant Slice block must absorb next turn's Strikes |
| Vulnerable ticks at end of round (after enemies act), not on the round it was applied | `combat._end_turn` | Roar's 3 stacks cover 3 enemy attacks, not 2 |
| Strength is added before Vulnerable multiplies | `cards.card_damage`, `enemies.move_damage` | Wurm at +7 Str vs Vulnerable |
| Shrinker Beetle alternates Chomp then Stomp after its opener | `data/enemies/shrinker_beetle.yaml` | Which turn needs 13 block |
| Mawler after Roar picks uniformly from the other two minus the last move | `enemies.next_intent` | Transition probabilities for the report |
| The two easy fights are distinct encounters | `run.new_run` | Mirrors "3 of 4 chosen per run" |

## Data provenance

- `data/cards.yaml`, `data/enemies/*.yaml`, `data/encounters.yaml` are the only inputs. Every
  file names its source and the date it was checked. `tests/test_data.py` fails on a missing
  source.
- Enemy pattern kinds: `cycle` (optional `opener`, then loop `moves`) and `random_no_repeat`
  (optional `opener`, uniform over `moves` minus the last move minus spent `once_per_fight`).
- **Game files never enter the repo.** The game is Godot 4 + C# (`sts2.dll`, unobfuscated).
  To verify a rule: install the game, extract the pack with GDRETools (macOS path
  `~/Library/Application Support/Steam/steamapps/common/Slay the Spire 2/SlayTheSpire2.app/Contents/Resources/Slay the Spire 2.pck`),
  decompile `sts2.dll` with ILSpy; card and enemy logic is under `src/Core/Models/`. Keep the
  output in `decompiled/` (gitignored, with `*.pck` and `*.dll`). What goes into git is the
  number in YAML with `source: decompiled <ClassName>`.

## Seeds

- Evaluation seeds are **100000–100999** (`evaluate.EVAL_SEED_START`). Training never uses them.
  Training seeds are below 100000.
- A seed drives the engine's `numpy.random.default_rng(seed)`. The agent gets its own stream,
  `default_rng([seed, 1])`, so a random agent's choices do not change the encounters and draws
  another agent sees on the same seed. Draws still depend on when cards are drawn, so two agents
  share encounters and enemy HP rolls exactly, and card draws only up to their own choices.
- Rows from the same seed are paired across agents: report "DQN cleared where greedy died"
  counts, not just two clear rates.

## Logs

`scripts/run_eval.py --agent X --n 1000 [--log]` writes `runs/X.csv` (one row per run:
`seed, agent, cleared, final_hp, fights_won, encounter_i, hp_lost_i, turns_i`) and, with `--log`,
`runs/X.jsonl` with one line per decision:

```json
{"seed": 100000, "agent": "greedy", "fight": 0, "encounter": "nibbit", "turn": 1,
 "state": {"player": {...}, "enemies": [{...}], "turn": 1},
 "legal": ["bash->0", "defend", "defend", "strike->0", "strike->0", "end"],
 "values": null, "chosen": 1}
```

`state` is `dataclasses.asdict(CombatState)`. `actions` mirrors `legal` in structured form
(`{hand_index, target}` or `{end: true}`) so a UI can map a card click to a legal index.
`values` is the agent's score per legal action when it has one (the DQN's Q-values); the
board's per-action bars read this field. `incoming` is the damage the player takes this turn
with zero block. Each run ends with one **terminal record**: `legal: []`, `chosen: null`,
`done: true`, `won`, and `results` (one entry per finished fight). `evaluate.decision_record`
is the single builder of this shape; the live server uses it too.

## Board

`scripts/serve_board.py` serves `minispire/board/static/` and a JSON API from stdlib
`http.server`; no framework, no build step, no dependencies. The page is a pure function of one
decision record: replay mode walks the records of a seed from `runs/<agent>.jsonl`, play mode
asks the server for the next record after each action. Both modes draw the same way.

| Route | Returns |
|---|---|
| `GET /api/meta` | card and enemy specs for rendering, agent names, fight count |
| `GET /api/replays` | per log: agent, seeds, and `cleared` / `final_hp` from the matching CSV |
| `GET /api/replay?agent=&seed=` | that seed's records, terminal record last |
| `POST /api/live/new {seed, agent}` | `{session, record}`; the record also carries `suggestion` (index of the agent's pick) |
| `POST /api/live/step {session, action}` | `{record}`; 400 on an illegal index |

Replay logs are indexed by byte offset per seed on first use, so loading a seed reads only
its lines. Live sessions are in-memory, at most 32. The server binds 127.0.0.1 only and
renders names from `data/` YAML into HTML without escaping; it is a local single-user tool.

Multi-enemy readiness: the page iterates `state.enemies`, clicking an enemy tile selects the
target, and a card click resolves to the legal action with that target.

## Baseline (MVP, 1,000 eval seeds)

| agent | clear rate | final HP (wins) | HP lost f1 / f2 / f3 |
|---|---|---|---|
| random | 0.030 | 15.9 | 37.6 / 32.5 / 32.1 |
| greedy | 1.000 | 51.2 | 6.7 / 6.8 / 31.6 |

Greedy already clears every seed. Clear rate therefore cannot separate a learned agent from
greedy on this configuration; final HP (and HP lost on the Mawler) can. Making the run harder
is an open decision: multi-enemy encounters (Group of Slimes, Pair of Nibbits), a lower starting
HP, or a fourth fight.

## Prior work

- [zhiyue/sts2-rl-agent](https://github.com/zhiyue/sts2-rl-agent): Python headless StS2 sim, 5
  characters, all acts, MaskablePPO, C# Harmony mod with a TCP/JSON bridge to the real game.
  No license: read as a reference for rule semantics and for the bridge design; do not copy.
- [Zamiell/slay-the-spire-2-emulator](https://github.com/Zamiell/slay-the-spire-2-emulator):
  C# NativeAOT core with Gymnasium envs, Act 1 Ironclad, MIT. Regenerates data tables from
  decompiled source.
- [ptrlrd/spire-codex](https://github.com/ptrlrd/spire-codex): the datamine the proposal cites.
- StS1 only: [rusted-spire](https://github.com/lhy-loveworld/rusted-spire),
  [Armarit78/SlayTheSpire_RL](https://github.com/Armarit78/SlayTheSpire_RL),
  [rob-pitkin/mini-spire](https://github.com/rob-pitkin/mini-spire) (shares our name, unrelated).

The simulator is not the contribution; the controlled comparison on a fixed seeded run is.

## Not in the MVP

- Multi-enemy encounters. `legal_actions`, `PlayCard.target` and `incoming_damage` already
  iterate over `enemies`; what is missing is the data and `new_combat` building more than one.
- `env.py` (observation vector, action mask over `hand_slot × target + end`, reward) and the DQN.
  Fix the action encoding before writing it: hand size varies, the network's output cannot.
- Ascension scaling, upgrades, relics beyond Burning Blood, potions, cards beyond the starter three.
