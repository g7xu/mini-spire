---
title: Slaying the Spire with Sequential Decision Making
kind: explanation
course: CS 238 / AA 228, Stanford, Autumn 2026
authors:
  - Shou-Yi (Ray) Hung <leit@stanford.edu>
  - Guoxuan (Jason) Xu <g7xu@stanford.edu>
  - Yueer Zhou <yueerz@stanford.edu>
---

# Slaying the Spire with Sequential Decision Making

Project proposal. The LaTeX source lives in the course report; this page is the working copy for the repo.

## Goal

*Slay the Spire 2* (Mega Crit, 2026) is a single-player card game. The player's character has a pool of health (HP) and a small deck of cards, and tries to climb a tower of three *acts*. Fights are turn-based: each turn the player draws 5 cards from a shuffled draw pile and gets 3 *energy* to spend on them. Attacks damage enemies; skills apply special effects, like adding *block*, which absorbs damage until the player's next turn. An *intent* icon above each enemy shows its next move. HP lost in one fight carries over to the next, and the run ends when HP reaches zero.

We will build an agent for a simplified version we call *Mini-Spire*. It keeps the full fight rules but shrinks the run:

- one character, fixed to the Ironclad, with its 10-card starting deck (5 Strike, 4 Defend, 1 Bash);
- three fights against first-act enemies (Overgrowth or Underdocks), two drawn from an easier pool and the last from a harder one;
- the starting relic, which heals 6 HP after each won fight;
- no card rewards, shops, potions, or boss.

Success means a higher *clear rate* (the fraction of runs that survive all three fights) and a higher average final HP than a random player and a greedy rule-based player. The problem fits this course because each card played trades damage now (or skills now) against HP lost later, and card draws are random.

> Figure (not yet in the repo): a fight. Bottom: the hand of cards. Green gem: energy left. Corners: draw and discard piles, with counts. Icons above enemies are intents (a sword with "11" = attack for 11 damage).

## Decision making

We model a whole run as an MDP (Kochenderfer et al., 2022). Each card played changes what is possible for the rest of the turn, and a fight's final HP is the next fight's starting HP, so decisions chain within turns, across turns, and across fights.

**States.** Player HP, block, energy, buffs/debuffs. The cards in hand, draw pile card count, and discard pile card count. Each enemy's HP, block, buffs/debuffs, and current intent (with values), as well as enemy type and count.

**Actions.** Play a card from the hand (and pick a target, if needed) or end the turn.

**Transitions.** Card effects are deterministic. Ending the turn lets each enemy act on its intent, then 5 new cards are drawn at random from the draw pile, reshuffling the discard pile into the draw pile when it runs out.

**Rewards (tentative).** A large reward for winning a fight, a larger reward for winning all 3 fights, and a penalty for each HP lost (since HP carries over). Losing a run gives a high penalty.

**Observations.** The player sees the full state. Only the order of the draw pile is hidden.

**Across the run.** The deck never changes and there are no choices between fights, so the fights interact only through HP: damage taken in the first fight is still missing in the third, and the 6 HP heal only partly refills it. The risk worth taking therefore depends on HP and fights left. With plenty of HP and one fight to go, the agent can accept a riskier line. With little HP and two fights to go, it should block more, because losing any fight ends the run.

## Sources of uncertainty

**Draw order.** The player sees which cards are in the draw pile but not their order. Every ordering is equally likely, so the card counts are the whole belief and need no update beyond removing drawn cards.

**Enemy behavior.** An intent shows only the next move. Some enemies repeat a fixed cycle (for example, buff first, then repeat a pattern). Others pick randomly among moves allowed by rules that depend on history. The Mawler, for example, never uses the same move twice in a row and roars at most once, so its next move depends on its last move and on whether it has roared. We model each enemy as a Markov chain over this pattern state, with patterns from the game wiki and a datamine of the game files (Spire Codex).

**Encounters.** Each fight's enemies are drawn at random from their respective pool, with HP rolled from a range.

## Sketches of (potential) solutions

We will write a Python simulator of Mini-Spire covering every Overgrowth weak and normal encounter (21 enemy types) and compare a few agents:

- a random player;
- a greedy rule-based player (block the incoming attack, then Bash, then Strike);
- a deep Q-network (DQN; Mnih et al., 2015) trained on the states above.

Over 1,000 seeded runs per agent we will report the clear rate, final HP, HP lost per fight, and turns per fight. Optionally, we can also build a view of the game and have a human play alongside the agent, to see whether humans outperform the learned policy.

**Stretch goals.** Connect the agent to the real game, then expand to the full Act 1 with route planning, and potentially Acts 2 and 3.

## References

- Mega Crit. *Slay the Spire 2*. 2026.
- Kochenderfer, Wheeler, and Wray. *Algorithms for Decision Making*. MIT Press, 2022.
- Mnih et al. "Human-level control through deep reinforcement learning." *Nature*, 2015.
- Slay the Spire 2 Wiki.
- Spire Codex (datamine of the game files).
