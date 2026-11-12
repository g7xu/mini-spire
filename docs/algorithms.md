# Algorithms and Experiments

## 1. Algorithms

| Method | Main idea | Experiment configuration |
|---|---|---|
| DFS | Exhaust current-turn card sequences and targets; exact expectations over card draws; cache equivalent states; execute one action and replan | Stop before the enemy phase at EndTurn; no fixed action-depth cutoff |
| Forward Search | Depth-limited MAX/CHANCE search that can cross turn boundaries | Depth 4 primitive actions; 3 sampled EndTurn successors; exact card-play draw outcomes |
| MCTS | Open-loop UCT with UCB1-style selection, resampled transitions and Greedy rollouts | 64 simulations per decision; horizon 160 actions; tree depth 24; exploration 0.7 |
| DQN | Learn masked Q values with replay and a target network; choose the best legal action at test time | Epsilon-greedy training; Huber TD loss |
| REINFORCE | Complete-episode policy gradient with a learned value baseline and entropy regularization | Sample legal actions during training and testing |

DFS and Forward Search use the leaf score:

```
score = projected_player_HP - w * remaining_non_minion_HP
projected_player_HP = HP - max(0, incoming_damage - block)
```

**w controls the preference for damage over preserving HP.** Dealing 10 more damage
adds 6 points at w=0.6, or 12 at w=1.2, with other features fixed. Original DFS and
Forward Search use **w=0.6**; the additional DFS configuration uses **w=1.2**, selected
on validation games. Combat victory scores `1000 + HP`; death scores `-1000`.
DFS exhausts the current turn; Forward Search does not exhaust the whole combat.

The three search methods use the known simulator online. DQN and REINFORCE learn
from simulator interactions and use their networks at test time.

## 2. Experiment settings

### Environment and state

The task is a fixed-deck Ironclad run: two distinct weak encounters, then one normal
encounter. The player starts with **80 HP**, **3 energy**, a **5-card hand**, and a deck
of **5 Strike, 4 Defend, 1 Bash**. Burning Blood heals **6 HP** after each combat win.
There are no map choices, rewards, shops, or upgrades. Card piles are unordered
multisets, with randomness sampled when drawing cards.

All methods use the same engine and legal actions, but their inputs differ:

| Method | State information |
|---|---|
| DFS / Forward Search | Current combat: player HP/energy/block/statuses, card-pile contents, enemies, intents and combat memory |
| MCTS | Current combat plus fight index and observed encounter prefix; unknown future fights are resampled |
| DQN / REINFORCE | Identical normalized float32 encoding: player/combat variables, four pile count vectors, enemy types/statuses/intents and move-occurrence flags, fight index and observed encounter indicators |

Agents do not receive future lineups or engine RNG state. Neural/MCTS actions use
**26 masked slots**: 5 card types × (4 enemy targets + no target), plus EndTurn.
Equivalent card copies share an action; the original Random baseline samples the
unmerged legal-action list. Episodes are capped at 2,000 environment actions.

### Reward and hyperparameters

Terminal utility is **0 on failure**, or **1 + 0.1 × final_HP / max_HP** on clearing
all three fights. Neural training and MCTS use discount **1.0** and potential shaping:

```
r = terminal_utility + 0.2 * (Phi(next) - Phi(current))
Phi(nonterminal) = (fight_index + 1 - remaining_enemy_HP / enemy_max_HP) / 3
                   + 0.1 * player_HP / max_HP
Phi(terminal) = 0
```

Enemy HP sums exclude minions; the denominator is at least 1. MCTS uses `0.3 * Phi`
at a nonterminal rollout cutoff.

| Parameter | DQN | REINFORCE |
|---|---|---|
| Network | Two 128-unit ReLU hidden layers | Policy and separate value baseline, each with two 128-unit ReLU layers |
| Optimizer / learning rate | Adam / 0.0003 | Separate Adam optimizers / 0.0003 |
| Gradient norm clip | 10 | 10 |
| Replay / minibatch | 20,000 transitions / 64 | Complete on-policy episode |
| Update schedule | After 512-action warmup, every 4 actions; target sync every 500 updates | One policy/baseline update per episode |
| Exploration | Epsilon 1.0 to 0.05 over 100,000 actions | Entropy coefficient 0.01 |

### Training, validation and test split

| Stage | Setting |
|---|---|
| Neural training | Seeds 0/1/2; 5,000 episodes per seed; training game seeds below 90000 |
| Neural selection | Every 500 episodes, evaluate seeds 90000–90099; select the checkpoint with highest mean validation utility |
| DFS weight selection | Compare w=0, 0.3, 0.6, 1.2 on seeds 90000–90049; select w=1.2 by mean validation utility |
| Formal test | Seeds 100000–100999; the same 1,000 games per configuration |

## 3. Results

The results and timings below use engine commit `dd63aee`.

Clear-rate intervals are 95% Wilson intervals. HP is averaged over successful runs.

| Configuration | Clears / 1,000 | Clear rate [95% CI] | HP on wins | Mean utility |
|---|---:|---:|---:|---:|
| Random | 19 | 1.9% [1.22, 2.95] | 14.00 | 0.01933 |
| Greedy | 568 | 56.8% [53.71, 59.84] | 34.41 | 0.59243 |
| DFS, original w=0.6 | 973 | 97.3% [96.10, 98.14] | 48.94 | 1.03252 |
| DFS, selected w=1.2 | 996 | 99.6% [98.98, 99.84] | 40.79 | 1.04679 |
| Forward Search, d=4 / k=3 / w=0.6 | 949 | 94.9% [93.36, 96.10] | 46.46 | 1.00412 |
| MCTS, 64 simulations | 610 | 61.0% [57.94, 63.98] | 25.52 | 0.62946 |
| DQN, seed 0 | 761 | 76.1% [73.36, 78.64] | 27.03 | 0.78671 |
| DQN, seed 1 | 721 | 72.1% [69.24, 74.79] | 31.65 | 0.74952 |
| DQN, seed 2 | 821 | 82.1% [79.60, 84.35] | 26.32 | 0.84801 |
| REINFORCE, seed 0 | 1 | 0.1% [0.02, 0.56] | 25.00 | 0.00103 |
| REINFORCE, seed 1 | 812 | 81.2% [78.66, 83.50] | 29.57 | 0.84201 |
| REINFORCE, seed 2 | 2 | 0.2% [0.05, 0.73] | 14.50 | 0.00204 |

Across training seeds, DQN achieves **76.77% ± 5.03 percentage points**, versus
**27.17% ± 46.79** for REINFORCE (mean ± sample standard deviation).

- **DFS gives the strongest observed result:** 97.3% with w=0.6 and 99.6% with w=1.2.
  The higher weight trades winning-game HP (48.94 → 40.79) for more clears.
- **Forward Search reaches 94.9%**; default MCTS reaches 61.0%, versus Greedy's 56.8%.
- **DQN is more consistent across seeds.** REINFORCE reaches 81.2% in one seed but
  almost never clears in the other two.

Results compare these configurations on the fixed three-fight task.

## 4. Runtime

### Training: 5,000 episodes per seed

Recorded CPU training times include earlier validation rounds, but exclude final
validation and test evaluation.

| Algorithm | Training seed | Selected checkpoint (episode) | Training time (s) |
|---|---:|---:|---:|
| DQN | 0 | 3,000 | 168.93 |
| DQN | 1 | 2,500 | 178.26 |
| DQN | 2 | 3,500 | 185.07 |
| REINFORCE | 0 | 4,000 | 43.30 |
| REINFORCE | 1 | 5,000 | 59.73 |
| REINFORCE | 2 | 2,000 | 84.08 |

DQN took about **3 minutes per seed**; REINFORCE took **43–84 seconds**.

### Evaluation: matched SC timing

All methods use the same SC CPU node and **100 game seeds (100000–100099)**.
Times measure a complete game, excluding model loading. DQN and REINFORCE
average their three selected checkpoints.

| Configuration | Mean time per game (s) |
|---|---:|
| Random | 0.0136 |
| Greedy | 0.0225 |
| DFS, w=0.6 | 0.1571 |
| DFS, w=1.2 | 0.1164 |
| Forward Search, d=4 / k=3 | 14.5904 |
| MCTS, 64 simulations | 39.5096 |
| DQN, average over 3 checkpoints | 0.0657 |
| REINFORCE, average over 3 checkpoints | 0.0480 |

Data: [full experiment results](../runs/project_comparison_20261111/results.csv), [timing data](../runs/runtime_sc_20261111/output/games.csv).
