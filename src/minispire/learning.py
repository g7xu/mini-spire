"""DQN and REINFORCE training, networks and checkpoints."""

from __future__ import annotations

import csv
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from time import perf_counter

import numpy as np
import torch
from torch import nn

from minispire.env import MiniSpireEnv, RewardConfig


def network(inputs, outputs, hidden):
    return nn.Sequential(
        nn.Linear(inputs, hidden),
        nn.ReLU(),
        nn.Linear(hidden, hidden),
        nn.ReLU(),
        nn.Linear(hidden, outputs),
    )


def masked_logits(values, masks):
    return values.masked_fill(~masks, -torch.inf)


def dqn_targets(rewards, terminated, next_masks, next_q, gamma):
    # Dead states have no legal actions. Avoid 0 * -inf -> NaN at terminal transitions.
    best = masked_logits(next_q, next_masks).amax(dim=1)
    best = torch.where(terminated, torch.zeros_like(best), best)
    return rewards + gamma * best


def discounted_returns(rewards, gamma):
    out, value = [], 0.0
    for reward in reversed(rewards):
        value = float(reward) + gamma * value
        out.append(value)
    return list(reversed(out))


@dataclass
class TrainConfig:
    algorithm: str = "dqn"
    episodes: int = 2000
    seed: int = 0
    hidden: int = 128
    lr: float = 3e-4
    gamma: float = 1.0
    shaping: float = 0.2
    hp_weight: float = 0.1
    max_steps: int = 2000
    batch_size: int = 64
    replay_capacity: int = 20000
    warmup: int = 512
    target_update: int = 500
    train_every: int = 4
    epsilon_start: float = 1.0
    epsilon_end: float = 0.05
    epsilon_steps: int = 100000
    entropy: float = 0.01
    device: str = "cpu"
    checkpoint_every: int = 500
    validation_every: int = 0
    validation_n: int = 100

    def validate(self):
        if self.algorithm not in ("dqn", "reinforce"):
            raise ValueError("unknown training algorithm")
        if not 0 <= self.seed < 90000:
            raise ValueError("training seed must be in [0, 90000)")
        if (
            min(
                self.episodes,
                self.hidden,
                self.max_steps,
                self.batch_size,
                self.replay_capacity,
                self.target_update,
                self.train_every,
                self.epsilon_steps,
            )
            < 1
        ):
            raise ValueError("training sizes and intervals must be positive")
        if (
            self.replay_capacity < self.batch_size
            or not 0 <= self.warmup <= self.replay_capacity
            or self.lr <= 0
        ):
            raise ValueError("invalid replay size, warmup or learning rate")
        if not 0 <= self.epsilon_end <= self.epsilon_start <= 1 or self.entropy < 0:
            raise ValueError("invalid exploration settings")
        if (
            min(self.checkpoint_every, self.validation_every) < 0
            or not 1 <= self.validation_n <= 10000
        ):
            raise ValueError("invalid checkpoint interval or validation seed count")
        RewardConfig(self.gamma, self.hp_weight, self.shaping)


class Replay:
    def __init__(self, capacity, observations, actions):
        self.obs = np.empty((capacity, observations), np.float32)
        self.next_obs = np.empty_like(self.obs)
        self.action = np.empty(capacity, np.int64)
        self.reward = np.empty(capacity, np.float32)
        self.terminated = np.empty(capacity, bool)
        self.mask = np.empty((capacity, actions), bool)
        self.capacity, self.size, self.pos = capacity, 0, 0

    def add(self, obs, action, reward, next_obs, terminated, mask):
        i = self.pos
        self.obs[i], self.action[i], self.reward[i] = obs, action, reward
        self.next_obs[i], self.terminated[i], self.mask[i] = next_obs, terminated, mask
        self.pos = (i + 1) % self.capacity
        self.size = min(self.size + 1, self.capacity)

    def sample(self, n, rng, device):
        ids = rng.choice(self.size, n, replace=False)
        return [
            torch.as_tensor(x[ids], device=device)
            for x in (self.obs, self.action, self.reward, self.next_obs, self.terminated, self.mask)
        ]


def save_checkpoint(path, model, encoder, cfg, baseline=None, progress=None):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    torch.save(
        {
            "format": 1,
            "algorithm": cfg.algorithm,
            "schema": encoder.schema,
            "inputs": encoder.n_observations,
            "outputs": encoder.n_actions,
            "hidden": cfg.hidden,
            "config": asdict(cfg),
            "progress": progress,
            "model": {k: v.detach().cpu() for k, v in model.state_dict().items()},
            "baseline": {k: v.detach().cpu() for k, v in baseline.state_dict().items()}
            if baseline is not None
            else None,
        },
        temporary,
    )
    temporary.replace(path)


def write_training_log(rows, path):
    if path is None:
        return
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    temporary.replace(path)


def load_checkpoint(path, algorithm):
    checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    if checkpoint.get("format") != 1 or checkpoint.get("algorithm") != algorithm:
        raise ValueError("unsupported checkpoint format or wrong algorithm")
    model = network(checkpoint["inputs"], checkpoint["outputs"], checkpoint["hidden"])
    model.load_state_dict(checkpoint["model"])
    model.eval()
    return model, checkpoint


def train(
    data,
    cfg: TrainConfig,
    checkpoint: Path,
    log_path: Path | None = None,
):
    cfg.validate()
    checkpoint = Path(checkpoint)
    started = perf_counter()
    torch.manual_seed(cfg.seed)
    # Small MLPs are faster and easier to reproduce with a single CPU thread.
    torch.set_num_threads(1)
    rng = np.random.default_rng([cfg.seed, 10])
    env = MiniSpireEnv(data, RewardConfig(cfg.gamma, cfg.hp_weight, cfg.shaping), cfg.max_steps)
    enc = env.encoder
    model = network(enc.n_observations, enc.n_actions, cfg.hidden).to(cfg.device)
    optimizer = torch.optim.Adam(model.parameters(), lr=cfg.lr)
    if cfg.algorithm == "dqn":
        target = network(enc.n_observations, enc.n_actions, cfg.hidden).to(cfg.device)
        target.load_state_dict(model.state_dict())
        target.eval()
        replay = Replay(cfg.replay_capacity, enc.n_observations, enc.n_actions)
        baseline = None
    else:
        baseline = network(enc.n_observations, 1, cfg.hidden).to(cfg.device)
        value_optimizer = torch.optim.Adam(baseline.parameters(), lr=cfg.lr)
    rows, steps, updates, best_score = [], 0, 0, -float("inf")
    validation_path = checkpoint.with_suffix(".validation.jsonl")
    if cfg.validation_every and validation_path.exists():
        raise ValueError(f"validation log already exists; use a new output path: {validation_path}")
    for episode in range(cfg.episodes):
        # Different model seeds yield different training sequences; no held-out seed is used.
        game_seed = int(rng.integers(90000))
        obs, info = env.reset(game_seed)
        trajectory, losses, total = [], [], 0.0
        epsilon = 0.0
        while True:
            mask = info["action_mask"]
            with torch.no_grad():
                values = model(torch.as_tensor(obs, device=cfg.device))
                logits = masked_logits(values, torch.as_tensor(mask, device=cfg.device))
            if cfg.algorithm == "dqn":
                frac = min(steps / cfg.epsilon_steps, 1)
                epsilon = cfg.epsilon_start + frac * (cfg.epsilon_end - cfg.epsilon_start)
                aid = (
                    int(rng.choice(np.flatnonzero(mask)))
                    if rng.random() < epsilon
                    else int(logits.argmax().item())
                )
            else:
                probabilities = torch.softmax(logits, dim=-1).cpu().numpy().astype(float)
                aid = int(rng.choice(enc.n_actions, p=probabilities / probabilities.sum()))
            nxt, reward, terminated, truncated, next_info = env.step(aid)
            steps += 1
            total += reward
            if cfg.algorithm == "dqn":
                # Time limits are truncations, not deaths: retain bootstrap on their last state.
                replay.add(obs, aid, reward, nxt, terminated, next_info["action_mask"])
                if replay.size >= max(cfg.batch_size, cfg.warmup) and steps % cfg.train_every == 0:
                    o, a, r, no, term, nm = replay.sample(cfg.batch_size, rng, cfg.device)
                    with torch.no_grad():
                        targets = dqn_targets(r, term, nm, target(no), cfg.gamma)
                    prediction = model(o).gather(1, a[:, None]).squeeze(1)
                    loss = nn.functional.smooth_l1_loss(prediction, targets)
                    optimizer.zero_grad()
                    loss.backward()
                    nn.utils.clip_grad_norm_(model.parameters(), 10)
                    optimizer.step()
                    losses.append(float(loss.item()))
                    updates += 1
                    if updates % cfg.target_update == 0:
                        target.load_state_dict(model.state_dict())
            else:
                trajectory.append((obs, mask, aid, reward))
            obs, info = nxt, next_info
            if terminated or truncated:
                break
        if cfg.algorithm == "reinforce":
            # REINFORCE requires complete Monte Carlo returns; never silently bootstrap a
            # time-limited trajectory and call it REINFORCE.
            if truncated:
                raise RuntimeError("policy-gradient episode truncated; increase --max-steps")
            o = torch.as_tensor(np.stack([t[0] for t in trajectory]), device=cfg.device)
            masks = torch.as_tensor(np.stack([t[1] for t in trajectory]), device=cfg.device)
            acts = torch.as_tensor([t[2] for t in trajectory], device=cfg.device)
            returns = torch.tensor(
                discounted_returns([t[3] for t in trajectory], cfg.gamma),
                dtype=torch.float32,
                device=cfg.device,
            )
            distribution = torch.distributions.Categorical(logits=masked_logits(model(o), masks))
            predicted = baseline(o).squeeze(1)
            advantage = returns - predicted.detach()
            weights = torch.pow(
                torch.tensor(cfg.gamma, device=cfg.device),
                torch.arange(len(trajectory), device=cfg.device),
            )
            policy_loss = -(weights * distribution.log_prob(acts) * advantage).sum()
            policy_loss -= cfg.entropy * distribution.entropy().sum()
            value_loss = nn.functional.mse_loss(predicted, returns)
            optimizer.zero_grad()
            policy_loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 10)
            optimizer.step()
            value_optimizer.zero_grad()
            value_loss.backward()
            nn.utils.clip_grad_norm_(baseline.parameters(), 10)
            value_optimizer.step()
            losses.append(float(policy_loss.item()))
            updates += 1
        rows.append(
            {
                "episode": episode + 1,
                "game_seed": game_seed,
                "steps": steps,
                "cleared": int(env.run.won),
                "final_hp": env.run.combat.player.hp,
                "return": total,
                "loss": float(np.mean(losses)) if losses else "",
                "epsilon": epsilon,
                "updates": updates,
                "truncated": int(truncated),
            }
        )
        if (episode + 1) % 100 == 0 or episode + 1 == cfg.episodes:
            recent = rows[-100:]
            write_training_log(rows, log_path)
            print(
                f"{cfg.algorithm} episode={episode + 1} steps={steps} "
                f"recent_clear={np.mean([r['cleared'] for r in recent]):.3f} "
                f"seconds={perf_counter() - started:.1f}",
                flush=True,
            )
        last = episode + 1 == cfg.episodes
        validate = cfg.validation_every and (
            (episode + 1) % cfg.validation_every == 0 or episode + 1 == cfg.episodes
        )
        if last or validate or (cfg.checkpoint_every and (episode + 1) % cfg.checkpoint_every == 0):
            progress = {
                "episodes_completed": episode + 1,
                "steps": steps,
                "updates": updates,
                "seconds": perf_counter() - started,
            }
            save_checkpoint(checkpoint, model, enc, cfg, baseline, progress)
        if validate:
            from minispire.agents import make_agent
            from minispire.evaluate import evaluate
            from minispire.metrics import summarize_rows

            model.eval()
            policy = make_agent(cfg.algorithm, checkpoint=checkpoint)
            metrics = summarize_rows(
                evaluate(data, policy, range(90000, 90000 + cfg.validation_n)),
                data.player.max_hp,
                cfg.hp_weight,
            )
            metrics.update(progress)
            with validation_path.open("a") as f:
                f.write(json.dumps(metrics) + "\n")
            score = metrics["terminal_value"]["mean"]
            if score > best_score:
                best_score = score
                save_checkpoint(
                    checkpoint.with_suffix(".best.pt"), model, enc, cfg, baseline, progress
                )
            model.train()
            print(
                f"validation episode={episode + 1} clear={metrics['clear_rate']:.3f} "
                f"value={score:.4f} best={best_score:.4f}",
                flush=True,
            )
    return rows
