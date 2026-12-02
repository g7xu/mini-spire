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
  state   frozen dataclasses                  Agent.act_run(data, run, legal, rng)
  cards   card effects, damage formula        random, greedy, turn DFS, forward search, mcts, dqn, reinforce
  enemies intent rules, intent damage                  │
  combat  new_combat / legal_actions / step            │
  run     new_run / run_step (3 fights, heal)          │
  rng     Rngs: setup, draw, ai, summon                │
            │                                          │
            └──────────────► minispire.evaluate ◄──────┘
                             seeded runs → CSV rows + JSONL decisions
                                        │
                   scripts/run_eval.py  scripts/play.py  minispire.board (replay + live)
```

Three rules hold everything apart:

1. **The engine has no numbers.** Every HP, damage, cost and pattern is in `data/`, each with a
   `source:` line. Changing a value is a YAML edit and a test, never a code change.
2. **The engine has no rewards.** Reward shaping belongs to the `env.py` wrapper so it can
   be tuned without touching the rules, and so random and greedy call the engine directly.
3. **`step` is pure and takes `rngs`.** `step(data, state, action, rngs) -> state` returns a
   new frozen state. `rngs` is an `engine.rng.Rngs` bundle of named generators (see Seeds);
   nothing reads global randomness. This is what makes "1,000 seeded runs" mean
   the same thing for every agent, and makes undo and what-if trivial for the board.

## State and actions

`CombatState(player, enemies, turn)`:

- Every creature: `hp, max_hp, block, strength, vulnerable, weak`.
- `Player` adds `energy, hand, draw, discard, exhaust, frail, tangled, shrink_from, constrict`.
  The piles are **sorted tuples**: multisets. The draw pile has no order in the state at all;
  drawing samples uniformly at draw time. Two states with the same cards in the same piles
  compare equal, and the hidden draw order cannot leak into an observation. `constrict` is one
  `(source slot, stacks)` pair per Strangler, so it stops when that slot dies.
- `Enemy` adds `kind, intent, history, artifact, slippery, minion, illusion, down_since`. The
  next intent is a function of the last entry in `history`, so pattern state is never stored
  separately. `down_since` is the round an illusion died in.
- `enemies` is in slot order, left to right, at most `data.MAX_ENEMIES = 4` (Swarm of Slimes).
  Slots are stable: a dead enemy keeps its slot, and a summon takes the next one.
- `CombatState.won` means every non-minion enemy is dead.
- Actions: `PlayCard(hand_index, target)` (target is `None` for skills) and `EndTurn()`.
  `legal_actions` enumerates them; `step` raises `ValueError` on an illegal one.

`RunState(encounters, combat, lineups, fight_index, hp_at_fight_start, results, done, won)`
wraps a combat and the carry-over. `lineups` holds every fight's enemies as rolled at run start,
one `SlotRoll(kind, hp, opener)` per slot; a fight's enemies are built from it when the fight
begins, with only their first intent left to roll. `results` is one `FightResult(encounter, hp_lost, turns)` per
finished fight.

## Rules

Values are base Ascension 0. All from slaythespire.wiki.gg, checked 2026-10-23; URLs in `data/`.

| Rule | Value |
|---|---|
| Ironclad | 80 HP, 3 energy/turn, draw 5/turn, deck 5 Strike 4 Defend 1 Bash |
| Burning Blood | +6 HP after each won fight, capped at max HP (applied after the last fight too) |
| Strike / Defend / Bash | 1: 6 dmg / 1: 5 block / 2: 8 dmg + 2 Vulnerable |
| Vulnerable | attacks against the target ×1.5 |
| Weak | the creature's attacks ×0.75 (no Overgrowth enemy applies it) |
| Shrink | player attacks ×0.7, no stacking, gone when the applier dies |
| Damage | `floor((base + strength) × shrink × weak × vulnerable)`, one floor at the end, per hit |
| Frail | block from cards ×0.75, floored; −1 at the end of each player turn |
| Block | absorbs before HP, per hit for multi-hit attacks |
| Artifact | each stack negates one debuff application to that enemy (Cubex Construct, 1) |
| Slippery | a hit that would cost HP costs exactly 1 and uses a stack; a fully blocked hit uses none (Inklet, 1) |
| Constrict | at the end of the player turn, take X damage (block absorbs it) while the applier lives |
| Tangled | attack cards cost 1 more; −1 at the end of each player turn |
| Slimed | status card, cost 1: draw 1, exhaust. Enemies shuffle it into the discard pile |
| Dazed | status card: unplayable; ethereal, so it exhausts if still in hand at end of turn |
| Summon | the new enemy takes the next slot and first acts the following round |
| Illusion | at 0 HP it is down, skips that round, and revives at full HP to act the next round |
| Minion | does not count towards winning; the fight ends when every non-minion is dead |
| Turn | ethereal cards exhaust, hand discards → Constrict → Frail/Tangled tick → enemies act in slot order → Vulnerable/Weak tick → turn+1 → player block 0, energy 3, draw 5 |
| Draw | sample from draw pile; when empty, discard becomes the draw pile mid-draw |
| Run | `fights: [weak, weak, normal]`: two distinct weak encounters, then one of 12 normal ones, each uniform; enemy HP uniform on its range |
| Randomness | separate per purpose, all derived from the run seed. `setup` is one stream that rolls all three fights' encounters, members and enemy HP up front. Card draws (`draw`), enemy moves (`ai`) and summoned enemies (`summon`) are not streams: each use builds a generator from the seed, the fight, the turn and the enemy slot, so two players on one seed draw the same hand and face the same enemy choices at the same turn of the same fight, however each got there. STS2 has the per-purpose split (Shuffle, MonsterAi, the combat streams) and rolls encounters up front from its UpFront stream ([tck.mn, v0.107.0](https://tck.mn/blog/correlated-randomness-sts2/)); keying by turn is ours, for the side-by-side comparison |

### Assumptions to verify against the decompiled source

The wiki is silent on these. Each is implemented one way and tested, so changing one is a
one-line edit plus a test update.

| Assumption | Where | Why it matters |
|---|---|---|
| Enemy block clears at the start of that enemy's action, so it survives the player's turn | `combat._end_turn` | Nibbit's Hesitant Slice block must absorb next turn's Strikes |
| Vulnerable ticks at end of round (after enemies act), not on the round it was applied | `combat._end_turn` | Roar's 3 stacks cover 3 enemy attacks, not 2 |
| Strength is added before Vulnerable multiplies | `cards.card_damage`, `enemies.move_damage` | Wurm at +7 Str vs Vulnerable |
| Shrinker Beetle alternates Chomp then Stomp after its opener | `data/enemies/shrinker_beetle.yaml` | Which turn needs 13 block |
| A pick that excludes moves (no-repeat, once-per-fight) renormalises the remaining weights | `enemies.choose` | Mawler after Roar, Flyconid after any move |
| The two weak fights are distinct encounters | `run.new_run` | Mirrors "3 of 4 chosen per run" |
| Enemies act left to right in their listed order | `combat._end_turn` | Who hits first when the player dies mid-round |
| Ruby Raiders' three are a uniform sample of the five | `data/encounters.yaml` | Encounter mix |
| Constrict from repeated casts adds (3, 6, 9 …) | `combat._end_turn` | The Strangler's damage over a long fight |
| Tangled lasts its stack count in player turns (1); the datamine text says "2 turns" | `combat._end_turn` | One or two turns of costlier attacks |
| A summoned enemy first acts the round after it appears | `combat._end_turn` | Whether the Eye adds Dazed on turn 1 |
| A killed illusion is untargetable until it revives | `state.Enemy.down_since` | Whether killing the Eye every turn stops all Dazed |
| Twig Slime (M) has no cap on consecutive Chomps | `data/enemies/twig_slime_m.yaml` | One site claims at most 2 in a row |
| Tracker Raider tracks only once | `data/enemies/tracker_raider.yaml` | Other sources loop back to Track |
| Enemy HP and random encounter members are rolled up front with the encounters; first intents are chosen when the fight starts; draws and enemy moves are keyed by fight and turn instead of running on as streams | `run.new_run`, `engine/rng.py` | The source covers encounters and names the streams, not when HP is rolled or how combat streams advance; keying by turn is what makes two players on one seed comparable |

## Data provenance

- `data/cards.yaml`, `data/enemies/*.yaml`, `data/encounters.yaml` are the only inputs. Every
  file names its source and the date it was checked. `tests/test_data.py` fails on a missing
  source.
- An enemy pattern is a transition graph on the last move: `start` and each `next[move]` is a
  move id or `{pick: {move: weight}}`, with optional `no_repeat` (a list, or `true` for all)
  and `once_per_fight`. A cycle that revisits a move from a different position (Fuzzy Wurm's
  Goop, Inhale, Goop) uses two move ids with identical stats, as the datamine does.
- An encounter is a named list of slots: an enemy id, `{enemy, opener}` for a slot-specific
  first move (Nibbit pair, middle Inklet), `{one_of: [...]}`, or `{sample: [...], k}` (Ruby
  Raiders). `validate()` rejects any encounter that can expand past `MAX_ENEMIES`.
- **Game files never enter the repo.** The game is Godot 4 + C# (`sts2.dll`, unobfuscated).
  To verify a rule: install the game, extract the pack with GDRETools (macOS path
  `~/Library/Application Support/Steam/steamapps/common/Slay the Spire 2/SlayTheSpire2.app/Contents/Resources/Slay the Spire 2.pck`),
  decompile `sts2.dll` with ILSpy; card and enemy logic is under `src/Core/Models/`. Keep the
  output in `decompiled/` (gitignored, with `*.pck` and `*.dll`). What goes into git is the
  number in YAML with `source: decompiled <ClassName>`.

## Seeds

- Evaluation seeds are **100000–100999** (`evaluate.EVAL_SEED_START`). Training never uses them.
  Training seeds are below 90000; 90000–99999 are reserved for validation.
- A seed drives `engine.rng.Rngs.from_seed(seed)`. `setup` is the stream `default_rng([seed, 2])`.
  `draw(turn, step)`, `ai(turn, slot)` and `summon(turn, slot)` each build
  `default_rng([seed, k, fight, turn, ...])` with k = 3, 4, 5 (see Rules), so what they give
  depends on where the fight is, not on how many numbers were pulled before. The agent gets its
  own stream, `default_rng([seed, 1])` (`rng.agent_rng`), so an agent's own randomness never
  moves the engine's.
- `new_run` rolls the whole setup from `setup` before the first draw: the three encounters, then
  each fight's members (`one_of`, `sample`) and every enemy's HP. Nothing during play reads
  `setup` again. So two agents on one seed meet **the same encounters, enemies and enemy HP in
  all three fights**, whatever happens in between (`tests/test_run.py`). Card draws and enemy
  moves follow play: they match only until the two agents' choices diverge, since a longer
  fight 1 pulls more from `draw` and `ai` before fight 2 begins.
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

`minispire/board/server.py` serves `minispire/board/static/` and a JSON API; no framework, no
build step, no dependencies. One `handle()` routes every request, behind two adapters: stdlib
`http.server` for local use (`scripts/serve_board.py`, http://127.0.0.1:8765, `--port` to move
it) and WSGI for Vercel (`api/index.py`, with `vercel.json` bundling `src/` and `data/`).

The server is **stateless and computes everything on request**: there is no cache, no session,
and it reads no log from `runs/`. Since the engine is deterministic given a seed, a game is fully
described by its seed, its agent and the legal-action indices taken so far. Every request sends
those, and the server rebuilds the run from the seed, replays the indices and returns the records
after the last one (`live_records`). The agent is asked for its pick at every decision on the
way, replayed or not, so its own random stream matches the original game. A request therefore
costs a replay of the run so far, which is milliseconds for a run of under 200 decisions.

| Route | Returns |
|---|---|
| `GET /` | the landing page (`static/home.html`) |
| `GET /play`, `/versus` | the game page (`static/index.html`); `/versus` opens its Versus tab |
| `GET /board` | one board (`static/board.html`), embedded by the page or on its own |
| `GET /api/meta` | card and enemy specs for rendering, agent names, fight count |
| `GET /api/replays?agent=&start=&count=` | `seed`, `cleared`, `final_hp` for `count` seeds (at most 100) from `start`, each run played now |
| `GET /api/replay?agent=&seed=` | that seed's full run as records, played now, terminal record last |
| `POST /api/live {seed, agent, actions, auto?}` | `{actions, records}`: the records after the last action. Each record carries `suggestion`, the index of the agent's pick. With `auto: "turn"` or `"fight"` the agent keeps playing its own picks to the end of its turn or of the fight, and `actions` comes back extended. 400 on an illegal index |

The page is a pure function of one decision record, whether that record came from a replay or
from live play, so both draw the same way. Watch an agent is live play in which the agent makes
every move (`auto: "turn"` for a turn, one suggestion for a card); the standalone `/board` replays
a seed with `/api/replay`. The evaluation seed list asks `/api/replays` for 50 seeds at a time,
which plays those 50 runs.

The site is public: there are no accounts and no login, and every route answers anyone.
Responses are frameable only by the same origin, since the page frames its boards. A
successful GET (pages, static files, `/api/meta`, replays) is a pure function of its URL and the
deployed code, so it is sent with `server.SHARED_CACHE`: the CDN keeps it and the browser
revalidates on every load. `/api/live` and every error are `no-store`. The function runs in
`sfo1` (`vercel.json`), next to most of the people who play it, because a human play waits on
one `/api/live` round trip per card.

The stage is drawn and played the way the game is: a fixed 960 x 640 scene scaled to its
column, the hand fanned at the bottom, energy and the draw pile bottom-left, discard and End Turn
bottom-right, intents above enemies, block and statuses under the HP bars. All art is original
inline SVG in `static/art.js` (scene, Ironclad, one sprite per enemy kind, card art, intent and
status icons); no image files and nothing taken from the game. `tests/test_board.py` fails if an
enemy or card in `data/` has no art.

Live play: drag a card (or click it, then click) onto an enemy to play an attack, with an arrow
from the card to the pointer; drag a skill above the hand to play it. Keys: 1-9/0 pick up the n-th
card of the hand, Enter plays it on the selected enemy (the one last clicked), E ends the turn,
Esc or right-click puts it back. A, S and X list the draw, discard and exhaust piles, as clicking
a pile does (the draw pile sorted, since its order is hidden); the same key again or Esc closes
the list, and no other key acts while it is open. Keys typed into a field, or with Cmd, Ctrl or
Alt held, are left alone. On the page the boards are frames, so the page forwards these keys to
your board when the focus is outside it. Hovering an intent, status, relic or keyword shows a
tooltip. Identical actions (two Strikes on the same enemy) share one row in the list beside the
stage.

Input is buffered, as in the game: you may pick up and play the next card while the last play's
request or animation is still running. A played card leaves the hand at once and waits in a row
mid-stage with its energy already taken off the orb; cards you can no longer afford after the
queue are not playable. The page sends the queued plays one at a time, each as a legal-action
index on the newest record, so each resolves against the state the plays before it left. Copies
of a card are identical, so a queued play takes any copy still in hand. A queued play that has
become illegal (energy short, target dead, card gone, or the fight or turn over, say because an
earlier play won the fight) is dropped: its card goes back to the hand and nothing is sent. End
turn queues behind any plays already waiting and stops further input until the enemy turn is
over. Since only plays actually made reach the action list, the records, the turn tables and undo
see exactly what was played. Undo waits for the queue to drain first; a new run drops it.

**The page** (`/`, `static/index.html` + `shell.js`) has three tabs, each keeping its own
boards, so switching away and back keeps your place: **Watch an agent** (one agent's run on a
seed, stepped a card or a turn at a time, undo one decision, Auto with a speed; the evaluation
seeds are listed with that agent's result), **Play** (your own run, compared with what a chosen
agent would have done) and **Versus** (`/versus` opens it: you or an agent against an agent on the
same seed, side by side). Each tab's 🎲 Random seed button writes a seed from 0 to 999,999 into
its seed box, so the run can be read off and replayed, and starts it. Every board is the board
page in embed mode
(`/board?embed=1&side=…&control=human|agent`) in an iframe: the page drives it with `postMessage`
commands (`new`, `step`, `turn`, `back`, `rate`, `advise`) and it reports its full record history
after every move. With you in a match, an agent board plays each turn once you have ended the same
turn (`POST /api/live` with `auto: "turn"`) and waits at the next fight if it gets there first;
agents alone advance with Next turn or Auto. Every side meets the same encounters, enemies and
enemy HP in all three fights, since the run's setup is rolled up front (see Seeds). Card draws and
enemy moves split as soon as two sides play differently, which is intended: the comparison is
what each side gets out of its turns.

Beside or below the boards, all computed from the records: a run summary (clear, final HP, HP
lost and turns per fight, damage dealt, block gained; between two sides the winner is decided by
clear, then final HP, then fewer turns) and one table per fight with, for each turn, the cards
played, damage to enemy HP, block gained and HP lost. A human board asks the comparison agent for
its pick at every decision, so your cards are underlined where it would have played something else
in your exact position, with an agreement rate over all your decisions. `/board` without `embed`
is still the single board with the written commentary beside it.

Animations live in `static/fx.js` and only ever move clones in an overlay, so the stage is still a
function of one record: stepping forward one record (replay ▶|, autoplay, or a live move) plays
the transition between the two records (card flies to the middle, hit and damage numbers, card
to the discard pile; end of turn: hand discarded, "Enemy Turn", each enemy acts in slot order,
"Player Turn", new hand dealt from the draw pile; the last kill of a fight: death, "Victory",
Burning Blood heal, next encounter walks in). Any other jump redraws at once. The record after a
fight's last kill already belongs to the next fight, so that hit's numbers are worked out in the
page from the card and the enemy's block. A newer step cancels a running transition, every
animation has a timer fallback so a page that is not painting cannot stall the game, and
`prefers-reduced-motion` turns them off.

## Baseline (1,000 eval seeds, full Overgrowth roster)

| agent | clear rate | final HP (wins) | HP lost f1 / f2 / f3 |
|---|---|---|---|
| random | 0.020 | 16.4 | 38.2 / 32.3 / 31.4 |
| greedy | 0.569 | 35.1 | 7.9 / 8.1 / 57.9 |

A seed's draws and enemy moves depend on how the engine keys its randomness (see Seeds), so
these numbers are comparable seed-for-seed only with runs from the same version of `engine/rng.py`.

Greedy's clear rate by third fight:

| encounter | clear | encounter | clear |
|---|---|---|---|
| Overgrowth Crawlers | 0.00 | Swarm of Slimes | 0.78 |
| A Pair of Nibbits | 0.09 | Shroom and Slime | 0.79 |
| Ruby Raiders | 0.18 | Fogmog | 0.84 |
| Overgrowth Flora | 0.23 | Inklets | 0.96 |
| Strangler and Friend | 0.27 | Mawler | 1.00 |
| Cubex Construct | 0.60 | Vine Shambler | 1.00 |

The weak pool is not the problem (about 8 HP lost per fight). The losses come from strength
scaling in multi-enemy fights: greedy spreads its Strikes across enemies and over-blocks while
Fuzzy Wurm, Nibbits and Brute Raider stack Strength. That is the room a learned agent has.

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

## Implemented learning and search

`env.py` provides observations, legal-action masks and rewards. Agents implement DFS,
Forward Search, MCTS, DQN and REINFORCE through `Agent.act_run()`. See
[Algorithms and results](algorithms.md) for settings and experiments.

## Not built yet

- Elites, bosses, the Underdocks act, Ascension scaling, upgrades, relics beyond Burning Blood,
  potions, and cards beyond the starter three and the two status cards.
