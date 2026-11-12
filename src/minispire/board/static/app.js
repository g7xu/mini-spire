// The stage is a function of one decision record; the board is a function of the record plus
// the one before it (to say what changed). Replay walks the records of a seed; play asks the
// server for the next record after each action.

const $ = (id) => document.getElementById(id);
const api = async (path, body) => {
  const res = await fetch(path, body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || res.statusText);
  return json;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Embedded in the page (/board?embed=1&side=left&control=human): stage only, one live game,
// driven by messages from the parent page; see shell.js.
const PARAMS = new URLSearchParams(location.search);
const EMBED = PARAMS.get("embed") ? { side: PARAMS.get("side") || "left", control: PARAMS.get("control") === "agent" ? "agent" : "human" } : null;

const S = {
  meta: null,
  mode: "replay",
  replays: [],
  replayAgent: null,
  replaySeed: null,
  frames: [],
  pos: 0,
  playing: false,
  timer: null,
  speed: 1,
  live: null, // play mode: {seed, agent, actions}
  busy: false,
  history: [], // play mode: records so far, last is current
  advise: !EMBED,
  turnRate: 2, // animation speed of an agent's turn on the versus page
  target: 0,
  hover: null, // index of the hand card under the pointer
  held: null, // the card being dragged or aimed: {el, i, how, targeted, target, ...}
  userPlayed: false, // the next card play came from a drag, so skip the agent's aiming beat
  bars: {}, // last drawn HP bar width per creature, so bars slide instead of jumping
  nextBars: {},
  seen: new Set(), // statuses already shown, so new ones pop in
  nextSeen: new Set(),
  seenReady: false,
  runKey: "",
  tipEl: null,
  playRun: 0,
  // Input buffering (play mode): plays you commit wait here and resolve in order against the
  // newest record; see enqueue() and pump().
  queue: [],
  qid: 0,
  pumping: false,
  lock: false, // a new run, an agent finishing the fight or an undo: no input until it is done
  gen: 0, // bumped by a new run, so a queue or request from the old run stops
  shown: null, // the record whose hand is in the DOM; lags the history during an animation
  lastPt: null, // last pointer position in stage pixels
  pile: null, // which pile view is open
};

// ---------- rules the page needs to narrate (mirrors the engine's numbers) ----------

const current = () => (S.mode === "replay" ? S.frames[S.pos] : S.history[S.history.length - 1]);
const previous = () => (S.mode === "replay" ? S.frames[S.pos - 1] : S.history[S.history.length - 2]);

const enemyName = (kind) => S.meta.enemies[kind].name;
const encounterName = (id) => S.meta.encounters[id].name;
const cardName = (cid) => S.meta.cards[cid].name;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// Multiset difference: the items of `a` left after removing one copy of each item of `b`.
const without = (a, b) => {
  const left = [...b];
  return a.filter((x) => {
    const i = left.indexOf(x);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
};

// Mirrors engine.enemies.move_damage_per_hit.
const perHit = (m, enemy, player) => {
  if (!m.damage) return 0;
  let d = m.damage + enemy.strength;
  if (enemy.weak > 0) d *= 0.75;
  if (player.vulnerable > 0) d *= 1.5;
  return Math.max(Math.floor(d), 0);
};

const intentOf = (enemy, player) => {
  const m = S.meta.enemies[enemy.kind].moves[enemy.intent];
  const kind = m.damage ? "attack" : { defend: "defend", buff: "buff", debuff: "debuff", status: "status", summon: "summon" }[m.type] || "buff";
  const per = perHit(m, enemy, player);
  const cards = Object.entries(m.add_cards || {});
  const bits = [];
  const words = [];
  if (m.damage) {
    bits.push(`${per}${m.hits > 1 ? `×${m.hits}` : ""}`);
    words.push(`hit for ${per}${m.hits > 1 ? ` ${m.hits} times` : ""}`);
  }
  if (m.block) {
    bits.push(`+${m.block} block`);
    words.push(`gain ${m.block} block`);
  }
  if (m.strength) {
    bits.push(`+${m.strength} str`);
    words.push(`gain ${m.strength} strength`);
  }
  if (m.vulnerable) {
    bits.push(`${m.vulnerable} vuln`);
    words.push(`make you vulnerable for ${plural(m.vulnerable, "turn")}`);
  }
  if (m.weak) {
    bits.push(`${m.weak} weak`);
    words.push(`weaken you for ${plural(m.weak, "turn")}`);
  }
  if (m.frail) {
    bits.push(`${m.frail} frail`);
    words.push(`make you frail for ${plural(m.frail, "turn")}`);
  }
  if (m.constrict) {
    bits.push(`${m.constrict} constrict`);
    words.push(`constrict you for ${m.constrict} more damage at the end of each of your turns`);
  }
  if (m.tangled) {
    bits.push("tangle");
    words.push(`tangle you so attacks cost 1 more for ${plural(m.tangled, "turn")}`);
  }
  if (m.shrink) {
    bits.push("shrink");
    words.push("shrink your attacks by 30%");
  }
  for (const [cid, n] of cards) {
    bits.push(`+${n} ${cardName(cid)}`);
    words.push(`shuffle ${n} ${cardName(cid)} into your discard pile`);
  }
  if (m.summon) {
    bits.push("summon");
    words.push(`summon ${(S.meta.enemies[m.summon] || {}).name || m.summon}`);
  }
  return { kind, name: m.name, label: bits.join(" "), words: words.join(" and "), total: per * m.hits };
};

// Mirrors engine.cards.card_damage and deal_damage for the narration of a Strike.
const strikeDamage = (p, e) => {
  let d = 6 + p.strength;
  if (p.shrink_from !== null) d *= 0.7;
  if (p.weak > 0) d *= 0.75;
  if (e.vulnerable > 0) d *= 1.5;
  return Math.max(Math.floor(d), 0);
};
const kills = (e, dmg) => {
  const loss = Math.max(dmg - e.block, 0);
  return (e.slippery > 0 && loss > 0 ? 1 : loss) >= e.hp;
};

const actionForCard = (rec, handIndex) => {
  const same = rec.actions.map((a, i) => [a, i]).filter(([a]) => a.hand_index === handIndex);
  if (!same.length) return -1;
  const hit = same.find(([a]) => a.target === null || a.target === S.target);
  return (hit || same[0])[1];
};

// Whether this board takes moves: live play, not finished, not an agent's board on the versus page.
const interactive = (rec) => S.mode === "play" && !rec.done && !(EMBED && EMBED.control === "agent");

// ---------- input buffering ----------
//
// A committed play becomes an intent {cid, target} (or {end}) for the turn it was made in. It
// leaves the hand at once and waits in a row mid-stage; pump() resolves the intents one at a time
// against the newest record. Copies of a card are identical, so an intent plays any copy of its
// card still in hand. One that is no longer legal (energy short, target dead, card gone, the
// fight or turn over) is dropped: its card goes back to the hand and nothing is sent. Only what
// was actually played reaches the action list, so the records and undo never see a dropped play.

const histIdx = (rec) => S.history.indexOf(rec);
const cardCost = (cid, p) => {
  const c = S.meta.cards[cid];
  return c.unplayable ? Infinity : c.cost + (p.tangled > 0 && c.type === "attack" ? 1 : 0);
};
// Intents of this record's turn that this record does not show as played yet.
const pendingFor = (rec) => {
  const k = histIdx(rec);
  return S.queue.filter((q) => q.fight === rec.fight && q.turn === rec.turn && (q.at === null || k <= q.at));
};
const spareEnergy = (rec) =>
  rec.state.player.energy -
  pendingFor(rec)
    .filter((q) => !q.end)
    .reduce((t, q) => t + q.cost, 0);
const endQueued = () => S.queue.some((q) => q.end);

// Whether the hand takes input now. Plays may be picked up while earlier ones are still resolving,
// as long as the hand on screen belongs to the newest record's turn and no end of turn is queued.
const acceptsInput = () => {
  const rec = current();
  const shown = S.shown;
  return !!rec && !!S.live && interactive(rec) && !S.lock && !endQueued() && !!shown && shown.fight === rec.fight && shown.turn === rec.turn;
};

// Hand index -> intent, for the cards of `rec`'s hand that are queued rather than in the fan.
function queuedSlots(rec) {
  const k = histIdx(rec);
  const hand = rec.state.player.hand;
  const out = new Map();
  const pend = pendingFor(rec).filter((q) => !q.end);
  const take = (q, j) => j >= 0 && hand[j] === q.cid && !out.has(j) && (out.set(j, q), true);
  const placed = new Set();
  // The one being played sits where the server played it; the rest keep the card you picked
  // while that hand is still drawn, then any copy.
  for (const q of pend) if (q.at === k && take(q, q.j)) placed.add(q);
  for (const q of pend) if (!placed.has(q) && q.base === k && take(q, q.hint)) placed.add(q);
  for (const q of pend) {
    if (placed.has(q)) continue;
    for (let j = hand.length - 1; j >= 0; j--) if (take(q, j)) break;
  }
  return out;
}

function drawEnergy(v) {
  const orb = $("energy");
  orb.innerHTML = `<span>${v}/${S.meta.player.energy}</span>`;
  orb.classList.toggle("empty", v <= 0);
}

// Mark queued and playable cards in the drawn hand against the energy left after the queue.
function refreshHand() {
  const rec = S.shown;
  if (!rec) return;
  const p = rec.state.player;
  const slots = queuedSlots(rec);
  const order = pendingFor(rec).filter((q) => !q.end);
  const spare = spareEnergy(rec);
  const ok = acceptsInput();
  let any = false;
  for (const el of $("hand").children) {
    const i = parseInt(el.dataset.i, 10);
    const q = slots.get(i);
    el.classList.toggle("queued", !!q);
    el.dataset.q = q ? order.indexOf(q) : "";
    const cost = cardCost(el.dataset.cid, p);
    const playable = ok && !q && !el.classList.contains("ghost") && actionForCard(rec, i) >= 0 && cost <= spare;
    any = any || playable;
    el.classList.toggle("playable", playable);
    const c = el.querySelector(".cost");
    if (c) c.classList.toggle("short", !q && cost > spare);
  }
  drawEnergy(spare);
  if (S.mode === "play") {
    const endBtn = $("end-turn");
    endBtn.disabled = !ok;
    endBtn.classList.toggle("nudge", ok && !any);
  }
  layoutHand();
}

function enqueue(intent) {
  const rec = S.shown;
  const p = rec.state.player;
  S.queue.push({ id: ++S.qid, ...intent, cost: intent.end ? 0 : cardCost(intent.cid, p), base: histIdx(rec), fight: rec.fight, turn: rec.turn, at: null, j: null });
  FX.state.rate = queueRate();
  refreshHand();
  pump();
}

// Plays queued behind the current one speed its animation up a little, as the game does.
const queueRate = () => 1 + 0.35 * Math.min(Math.max(S.queue.length - 1, 0), 2);

// The legal-action index this intent plays in `rec`, or -1 if it has become illegal. Any copy of
// the card will do; the one already shown waiting in the queue (`prefer`) goes first.
function resolve(q, rec, prefer = -1) {
  if (!rec || rec.done || rec.fight !== q.fight || rec.turn !== q.turn) return -1;
  if (q.end) return rec.actions.findIndex((a) => a.end);
  const hand = rec.state.player.hand;
  if (hand[prefer] === q.cid && actionAt(rec, prefer, q.target) >= 0) return actionAt(rec, prefer, q.target);
  for (let j = 0; j < hand.length; j++) {
    if (hand[j] !== q.cid) continue;
    const ai = actionAt(rec, j, q.target);
    if (ai >= 0) return ai;
  }
  return -1;
}

// Send the queued intents one at a time; each waits for the previous play's record and animation.
async function pump() {
  if (S.pumping) return;
  S.pumping = true;
  const gen = S.gen;
  try {
    while (gen === S.gen && S.queue.length) {
      while (S.busy && gen === S.gen) await new Promise((r) => setTimeout(r, 30));
      if (gen !== S.gen) break;
      const q = S.queue[0];
      const rec = current();
      const drawn = S.shown === rec ? [...queuedSlots(rec)].find(([, x]) => x === q) : null;
      const ai = resolve(q, rec, drawn ? drawn[0] : -1);
      if (ai < 0) {
        S.queue.shift();
        refreshHand();
        continue;
      }
      q.at = S.history.length - 1;
      q.j = q.end ? null : rec.actions[ai].hand_index;
      S.userPlayed = true;
      try {
        await live(S.live.actions.concat([ai]), undefined, queueRate());
      } catch (err) {
        // The server refused the play: forget the queue and redraw the newest record.
        console.warn(err);
        S.queue = [];
        render();
        return;
      } finally {
        if (S.queue[0] === q) S.queue.shift();
      }
      refreshHand();
    }
  } finally {
    S.pumping = false;
    if (gen === S.gen && S.shown) refreshHand();
  }
}

const waitIdle = async () => {
  while (S.busy || S.pumping) await new Promise((r) => setTimeout(r, 30));
};

// A play from the action list or the agent's pick: a legal-action index on the newest record.
function playIndex(ai) {
  const rec = current();
  if (!acceptsInput() || S.shown !== rec || ai === null || ai === undefined || !rec.actions[ai]) return;
  cancelHeld();
  const a = rec.actions[ai];
  if (a.end) enqueue({ end: true });
  else enqueue({ cid: rec.state.player.hand[a.hand_index], target: a.target, hint: a.hand_index });
}

function endTurnNow() {
  if (!acceptsInput()) return;
  cancelHeld();
  enqueue({ end: true });
}

const highlightIndex = (rec) => (S.mode === "replay" ? rec.chosen : S.advise ? rec.suggestion : null);

const describeAction = (rec, i) => {
  if (i === null || i === undefined || !rec.actions[i]) return "";
  const a = rec.actions[i];
  if (a.end) return "End the turn";
  const name = cardName(rec.state.player.hand[a.hand_index]);
  const target = a.target === null ? "" : ` on ${enemyName(rec.state.enemies[a.target].kind)}`;
  return `${name}${target}`;
};

// Why the agent picks what it picks. Greedy's rule order is known, so its reason is derived;
// other agents get a generic line until they expose values.
const explain = (rec, i) => {
  if (i === null || i === undefined || !rec.actions[i]) return "";
  const who = rec.agent === "greedy" ? "Greedy" : rec.agent === "random" ? "Random" : rec.agent;
  const what = describeAction(rec, i);
  const p = rec.state.player;
  const a = rec.actions[i];
  if (rec.agent === "random") return `${who} picks ${what}: one of ${rec.legal.length} legal actions, chosen uniformly.`;
  if (rec.agent === "mcts") return `${who} picks ${what} using Monte Carlo tree search. The bars show mean simulated returns.`;
  if (rec.agent === "turn_dfs") return `${who} picks ${what} by enumerating this turn's legal plays and averaging card draws. The bars show heuristic scores.`;
  if (rec.agent === "forward_search") return `${who} picks ${what} using depth-limited forward search with sampled enemy turns. The bars show heuristic scores.`;
  if (rec.agent === "reinforce") return `${who} samples ${what} from its learned policy over legal actions. The bars show policy logits.`;
  if (rec.agent !== "greedy") {
    return rec.values ? `${who} picks ${what}, its highest-valued action.` : `${who} picks ${what}.`;
  }
  if (a.end) return `${who} ends the turn: with ${p.energy} energy left there is nothing it wants to play.`;
  const cid = p.hand[a.hand_index];
  if (cid === "defend") return `${who} plays ${what}: block ${p.block} is below the incoming ${rec.incoming}, and it always blocks first.`;
  const blocked = rec.incoming === 0 ? "nothing is attacking this turn" : p.block >= rec.incoming ? `block ${p.block} already covers the incoming ${rec.incoming}` : "no Defend is left to play";
  if (cid === "slimed") return `${who} plays ${what}: nothing else it wants is playable, and Slimed replaces itself with a draw.`;
  const e = rec.state.enemies[a.target];
  if (cid === "bash") return `${who} plays ${what}: ${blocked}, so it Bashes the enemy with the most HP to make it vulnerable.`;
  const dmg = strikeDamage(p, e);
  if (kills(e, dmg)) return `${who} plays ${what}: ${dmg} damage finishes it.`;
  const why = e.slippery > 0 ? ` (Slippery turns it into 1)` : "";
  return `${who} plays ${what}: ${blocked} and no Bash is in hand, so it Strikes the lowest-HP enemy for ${dmg}${why}.`;
};

// What changed between two consecutive records, as short sentences.
const diff = (prev, cur) => {
  const out = [];
  if (!prev) return out;
  const pp = prev.state.player;
  const cp = cur.state.player;
  const chosen = S.mode === "replay" ? prev.chosen : prev.taken;
  const act = chosen !== null && chosen !== undefined ? prev.actions[chosen] : null;

  if (cur.fight !== prev.fight) {
    const r = cur.results[cur.results.length - 1];
    out.push(`Won ${encounterName(r.encounter)} in ${r.turns} turns, losing ${r.hp_lost} HP. Burning Blood heals 6, to ${cp.hp}.`);
    out.push({ turn: `Fight ${cur.fight + 1}: ${encounterName(cur.encounter)}` });
    out.push({ turn: "Turn 1" });
    out.push(`Drew ${cp.hand.map(cardName).join(", ")}.`);
    return out;
  }
  if (act && !act.end) {
    const cid = pp.hand[act.hand_index];
    const card = S.meta.cards[cid];
    let line = `Played ${card.name}`;
    if (act.target !== null) {
      const pe = prev.state.enemies[act.target];
      const ce = cur.state.enemies[act.target];
      const blocked = pe.block - ce.block;
      const dealt = pe.hp - ce.hp;
      line += ` on ${enemyName(pe.kind)}: ${dealt} damage${blocked > 0 ? ` (${blocked} blocked)` : ""}`;
      if (ce.slippery < pe.slippery) line += ", Slippery cut it to 1";
      if (ce.vulnerable > pe.vulnerable) line += `, now vulnerable for ${plural(ce.vulnerable, "turn")}`;
      if (card.vulnerable && ce.artifact < pe.artifact) line += ", Artifact blocked the Vulnerable";
      if (ce.hp <= 0) line += ce.illusion ? ". It goes down and will revive" : ". It dies";
    }
    if (card.block) line += `: block ${pp.block} → ${cp.block}${pp.frail > 0 ? " (Frail)" : ""}`;
    if (card.draw) {
      const drawn = without(cp.hand, pp.hand.filter((_, j) => j !== act.hand_index));
      line += `, drew ${drawn.length ? drawn.map(cardName).join(", ") : "nothing"}`;
    }
    if (card.exhaust) line += ", exhausted";
    out.push(line + ".");
    return out;
  }
  if (act && act.end) {
    const dazed = pp.hand.filter((c) => S.meta.cards[c].ethereal).length;
    if (dazed) out.push(`${plural(dazed, "Dazed")} in hand exhausted.`);
    const constrict = (pp.constrict || []).filter(([slot]) => prev.state.enemies[slot].hp > 0).reduce((t, [, n]) => t + n, 0);
    if (constrict) out.push(`Constrict deals ${constrict}${pp.block ? `, ${Math.min(pp.block, constrict)} blocked` : ""}.`);
    let hits = 0;
    prev.state.enemies.forEach((pe, i) => {
      const ce = cur.state.enemies[i];
      const revived = pe.hp <= 0 && pe.illusion && ce && ce.hp > 0;
      if (pe.hp <= 0 && !revived) return;
      if (revived) out.push(`${enemyName(pe.kind)} revives at full HP.`);
      const intent = intentOf(revived ? { ...pe, hp: pe.max_hp } : pe, pp);
      let line = `${enemyName(pe.kind)} uses ${intent.name}`;
      const effects = [];
      if (intent.total) {
        effects.push(`${intent.total} damage`);
        hits += intent.total;
      }
      if (ce && ce.strength > pe.strength) effects.push(`strength ${pe.strength} → ${ce.strength}`);
      if (ce && ce.block > 0) effects.push(`${ce.block} block`);
      const m = S.meta.enemies[pe.kind].moves[pe.intent];
      if (m.vulnerable) effects.push(`you are vulnerable for ${plural(cp.vulnerable, "turn")}`);
      if (m.frail) effects.push(`you are frail for ${plural(cp.frail, "turn")}`);
      if (m.tangled) effects.push("your attacks cost 1 more next turn");
      if (m.constrict) effects.push(`Constrict now ${(cp.constrict || []).reduce((t, [, n]) => t + n, 0)}`);
      if (m.shrink) effects.push("your attacks are shrunk by 30%");
      for (const [cid, n] of Object.entries(m.add_cards || {})) effects.push(`${n} ${cardName(cid)} into your discard`);
      if (m.summon) effects.push(`${enemyName(m.summon)} appears`);
      if (effects.length) line += `: ${effects.join(", ")}`;
      out.push(line + ".");
    });
    const lost = pp.hp - cp.hp;
    if (hits || constrict) out.push(lost > 0 ? `You lose ${lost} HP this round.` : "Your block took all of it.");
    if (!cur.done) {
      out.push({ turn: `Turn ${cur.turn}` });
      out.push(`Drew ${cp.hand.map(cardName).join(", ")}. Energy back to ${cp.energy}, block reset.`);
    }
    return out;
  }
  return out;
};

// ---------- stage pieces ----------

const STATUS_INFO = {
  str: ["Strength", "Adds to the damage of every attack hit."],
  vuln: ["Vulnerable", "Takes 50% more damage from attacks."],
  weak: ["Weak", "Deals 25% less attack damage."],
  frail: ["Frail", "Gains 25% less Block from cards."],
  tangled: ["Tangled", "Attacks cost 1 more energy."],
  constrict: ["Constricted", "Takes this much damage at the end of each turn while the Strangler lives."],
  shrink: ["Shrunk", "Attacks deal 30% less damage while the Beetle lives."],
  artifact: ["Artifact", "Negates the next debuff applied to it."],
  slippery: ["Slippery", "The next hit that would cost HP costs only 1."],
  minion: ["Minion", "Does not need to die for the fight to be won."],
  illusion: ["Illusion", "At 0 HP it goes down for a round, then revives at full HP."],
};
const KEYWORDS = {
  vulnerable: STATUS_INFO.vuln,
  exhaust: ["Exhaust", "Removed until the end of the fight when played."],
  ethereal: ["Ethereal", "Exhausted if it is still in your hand at the end of the turn."],
  unplayable: ["Unplayable", "Cannot be played."],
};
const PLAY_LINE = 400; // a skill released above this stage y is played
const HAND_Y = 560;

const tip = (t, d) => `data-tt="${esc(t)}" data-td="${esc(d)}"`;
const pct = (hp, max) => Math.max(0, (100 * hp) / max);

const statusList = (c) => {
  const out = [];
  const constrict = (c.constrict || []).reduce((t, [, n]) => t + n, 0);
  if (c.strength) out.push(["str", c.strength]);
  if (c.vulnerable) out.push(["vuln", c.vulnerable]);
  if (c.weak) out.push(["weak", c.weak]);
  if (c.frail) out.push(["frail", c.frail]);
  if (c.tangled) out.push(["tangled", c.tangled]);
  if (constrict) out.push(["constrict", constrict]);
  if (c.shrink_from !== undefined && c.shrink_from !== null) out.push(["shrink", ""]);
  if (c.artifact) out.push(["artifact", c.artifact]);
  if (c.slippery) out.push(["slippery", c.slippery]);
  if (c.minion) out.push(["minion", ""]);
  if (c.illusion) out.push(["illusion", ""]);
  return out;
};

// Mirrors engine.cards.card_damage: one floor at the end.
const cardDamage = (base, p, e) => {
  let d = base + (p ? p.strength : 0);
  if (p && p.shrink_from !== null && p.shrink_from !== undefined) d *= 0.7;
  if (p && p.weak > 0) d *= 0.75;
  if (e && e.vulnerable > 0) d *= 1.5;
  return Math.max(Math.floor(d), 0);
};
const num = (v, base) => `<span class="num ${v > base ? "up" : v < base ? "down" : ""}">${v}</span>`;
const kw = (k) => `<span class="kw">${KEYWORDS[k][0]}</span>`;
const cardDesc = (c, p, e) => {
  if (c.unplayable) return `${kw("unplayable")}.${c.ethereal ? ` ${kw("ethereal")}.` : ""}`;
  const parts = [];
  if (c.damage) parts.push(`Deal ${num(cardDamage(c.damage, p, e), c.damage)} damage.`);
  if (c.block) parts.push(`Gain ${num(p && p.frail > 0 ? Math.floor(c.block * 0.75) : c.block, c.block)} Block.`);
  if (c.vulnerable) parts.push(`Apply ${c.vulnerable} ${kw("vulnerable")}.`);
  if (c.draw) parts.push(`Draw ${plural(c.draw, "card")}.`);
  if (c.exhaust) parts.push(`${kw("exhaust")}.`);
  return parts.join("<br>");
};
const cardKeywords = (c) => ["vulnerable", "exhaust", "ethereal", "unplayable"].filter((k) => c[k]).map((k) => KEYWORDS[k]);

function cardHtml(cid, p, cls = "", attrs = "") {
  const c = S.meta.cards[cid];
  let cost = "";
  if (!c.unplayable) {
    const extra = p && p.tangled > 0 && c.type === "attack" ? 1 : 0;
    const v = c.cost + extra;
    cost = `<span class="cost ${extra ? "up" : ""} ${p && v > p.energy ? "short" : ""}">${v}</span>`;
  }
  return (
    `<div class="card ${c.type} ${cls}" data-cid="${esc(cid)}" ${attrs}>` +
    `<div class="frame"><div class="face"></div></div><div class="art">${ART.CARD_ART[cid] || ""}</div>` +
    `<div class="ribbon"><span>${esc(c.name)}</span></div><div class="type">${esc(c.type)}</div>` +
    `<div class="desc"><div>${cardDesc(c, p)}</div></div>${cost}</div>`
  );
}

function intentHtml(e, p) {
  const m = S.meta.enemies[e.kind].moves[e.intent];
  const it = intentOf(e, p);
  // One icon per effect, each beside its own amount. Debuffs, added cards and summons carry no
  // number: their amounts are turns or card counts, which read wrongly next to damage and block.
  const amount = {
    attack: m.damage ? `${perHit(m, e, p)}${m.hits > 1 ? `x${m.hits}` : ""}` : "",
    defend: m.block ? `${m.block}` : "",
    buff: m.strength ? `+${m.strength}` : "",
  };
  const kinds = [];
  const push = (k) => !kinds.includes(k) && kinds.push(k);
  push(m.damage ? "attack" : ART.ICONS[it.kind] ? it.kind : "buff");
  if (m.block) push("defend");
  if (m.strength) push("buff");
  if (m.vulnerable || m.weak || m.frail || m.constrict || m.tangled || m.shrink) push("debuff");
  if (Object.keys(m.add_cards || {}).length) push("status");
  if (m.summon) push("summon");
  const parts = kinds.map((k) => {
    const icon = k === "attack" ? ART.ICONS.attack(it.total) : ART.ICONS[k];
    return `<span class="part">${icon}${amount[k] ? `<span class="n">${amount[k]}</span>` : ""}</span>`;
  });
  return `<div class="intent ${it.kind}" ${tip(it.name, `Intends to ${it.words}.`)}>${parts.join("")}</div>`;
}

function vitalsHtml(c, key) {
  const w = pct(c.hp, c.max_hp);
  const from = S.bars[key] ?? w;
  S.nextBars[key] = w;
  return (
    `<div class="vitals ${c.block ? "blocking" : ""}" data-key="${key}"><span class="block ${c.block ? "on" : ""}" ${tip("Block", "Absorbs attack damage until the start of its next turn.")}>${c.block}</span>` +
    `<div class="hpbar"><i class="lag" style="--w:${from}%" data-w="${w}"></i><i class="fill" style="--w:${from}%" data-w="${w}"></i><span>${Math.max(c.hp, 0)}/${c.max_hp}</span></div></div>`
  );
}

function statusesHtml(c, key) {
  const html = statusList(c)
    .map(([cls, n]) => {
      const id = `${key}:${cls}`;
      S.nextSeen.add(id);
      const fresh = S.seenReady && !S.seen.has(id);
      const [t, d] = STATUS_INFO[cls];
      return `<span class="status ${fresh ? "new" : ""}" ${tip(n !== "" ? `${t} ${n}` : t, d)}>${ART.STATUS[cls]}${n !== "" ? `<b>${n}</b>` : ""}</span>`;
    })
    .join("");
  return `<div class="statuses">${html}</div>`;
}

function creatureHtml(c, kind, i, isEnemy, p, opt) {
  let h = ART.HEIGHT[kind] || 140;
  if (opt.crowd) h = Math.round(h * 0.8);
  const w = isEnemy ? Math.max(104, Math.min(190, Math.round(h * 0.9))) : 190;
  const dead = c.hp <= 0;
  const down = dead && isEnemy && c.illusion;
  const key = isEnemy ? `e${i}` : "p";
  let intent = "";
  if (isEnemy && !dead) intent = intentHtml(c, p);
  if (down) intent = `<div class="intent down" ${tip("Down", "Revives at full HP next round.")}>${ART.ICONS.down}</div>`;
  const cls = [
    "creature",
    isEnemy ? "enemy" : "player",
    ART.FLOATS.has(kind) ? "floats" : "",
    dead ? (down ? "down" : "dead") : "",
    isEnemy && opt.enterFrom !== undefined && i >= opt.enterFrom ? "entering" : "",
  ].join(" ");
  return (
    `<div class="${cls}" data-i="${i}" style="--cw:${w}px;--h:${h}px;--d:${-(i * 0.8)}s">` +
    `<div class="sprite">${intent}<div class="body">${ART.SPRITES[kind] || ""}</div><div class="reticle"><b></b><b></b><b></b><b></b></div></div>` +
    `${vitalsHtml(c, key)}${statusesHtml(c, key)}${isEnemy ? `<div class="name">${esc(enemyName(kind))}</div>` : ""}</div>`
  );
}

const enemyEl = (i) => $("enemy-side").querySelector(`.creature[data-i="${i}"]`);
const playerEl = () => $("player-side").querySelector(".creature");
const bodyOf = (el) => el && el.querySelector(".body");
const spriteOf = (el) => el && el.querySelector(".sprite");

// Move a creature's bar, block and HP text to new values now (mid-animation).
function setBar(el, hp, max, block) {
  if (!el) return;
  const v = el.querySelector(".vitals");
  const w = pct(hp, max);
  v.querySelectorAll(".lag, .fill").forEach((i) => i.style.setProperty("--w", `${w}%`));
  v.querySelector(".hpbar span").textContent = `${Math.max(hp, 0)}/${max}`;
  const b = v.querySelector(".block");
  b.textContent = block;
  b.classList.toggle("on", block > 0);
  v.classList.toggle("blocking", block > 0);
  S.bars[v.dataset.key] = w;
  if (v.dataset.key === "p") {
    const hpEl = $("tb-hp");
    if (hpEl) hpEl.lastChild.textContent = ` ${Math.max(hp, 0)}/${max}`;
  }
}

// ---------- render ----------

function renderStage(rec, opt = {}) {
  const st = rec.state;
  const p = st.player;
  const hl = highlightIndex(rec);
  const hlAction = hl !== null && hl !== undefined ? rec.actions[hl] : null;
  const live = interactive(rec);

  const runKey = `${S.mode}|${rec.seed}|${rec.agent}|${rec.fight}`;
  if (runKey !== S.runKey) {
    S.runKey = runKey;
    S.bars = {};
    S.seen = new Set();
    S.seenReady = false;
  }
  S.nextBars = {};
  S.nextSeen = new Set();

  $("top-left").innerHTML = `<span class="who">Ironclad</span><span class="hp" id="tb-hp" ${tip("Hit Points", "HP carries over between fights. The run ends at 0.")}>${ART.HEART}<span> ${Math.max(p.hp, 0)}/${p.max_hp}</span></span>`;
  $("top-mid").innerHTML = `Fight <b>${rec.fight + 1}</b> / ${S.meta.fights} &nbsp;·&nbsp; ${esc(encounterName(rec.encounter))}`;
  const who = EMBED ? (EMBED.control === "human" ? "You" : esc(rec.agent)) : S.mode === "replay" ? esc(rec.agent) : "";
  $("top-right").innerHTML = `Turn <b>${rec.turn}</b> &nbsp;·&nbsp; ${who ? `${who} · ` : ""}seed ${rec.seed}`;
  $("relics").innerHTML = `<div class="relic" ${tip("Burning Blood", `At the end of each won fight, heal ${S.meta.player.relic_heal ?? 6} HP.`)}>${ART.RELIC}</div>`;

  $("player-side").innerHTML = creatureHtml(p, "ironclad", 0, false, p, {});
  const crowd = st.enemies.length >= 3;
  $("enemy-side").classList.toggle("crowd", crowd);
  $("enemy-side").innerHTML = st.enemies.map((e, i) => creatureHtml(e, e.kind, i, true, p, { crowd, enterFrom: opt.enterFrom })).join("");

  // Bars start where the last drawing left them and slide to the new value.
  void $("stage").offsetWidth;
  $("stage").querySelectorAll(".hpbar [data-w]").forEach((i) => i.style.setProperty("--w", `${i.dataset.w}%`));
  S.bars = S.nextBars;
  S.seen = S.nextSeen;
  S.seenReady = true;

  const orb = $("energy");
  orb.innerHTML = `<span>${p.energy}/${S.meta.player.energy}</span>`;
  orb.classList.toggle("empty", p.energy === 0);
  orb.setAttribute("data-tt", "Energy");
  orb.setAttribute("data-td", `Cards cost energy. You get ${S.meta.player.energy} at the start of each turn.`);
  $("draw").innerHTML = `${ART.DECK}<b>${p.draw.length}</b>`;
  $("discard").innerHTML = `${ART.DISCARD}<b>${p.discard.length}</b>`;
  $("exhaust").innerHTML = `${ART.EXHAUST}<b>${p.exhaust.length}</b>`;
  $("exhaust").hidden = p.exhaust.length === 0;

  renderHand(rec, opt.hand || {});
  if (S.pile && pileOpen()) showPile(S.pile);

  const endBtn = $("end-turn");
  endBtn.classList.toggle("pick", !!(hlAction && hlAction.end));
  if (!live || opt.hand?.hidden) {
    // With a hand drawn on a board you play, refreshHand() has set these from the queue.
    endBtn.disabled = !live || !acceptsInput();
    endBtn.classList.remove("nudge");
  }

  const banner = $("banner");
  if (rec.done && opt.banner !== false) {
    const lines = rec.results.map((r) => `${encounterName(r.encounter)}: lost ${r.hp_lost} HP in ${r.turns} turns`);
    banner.className = `banner ${rec.won ? "won" : "lost"}`;
    banner.innerHTML = `<div>${rec.won ? "Victory" : "Defeat"}<small>${rec.won ? "All three fights cleared" : `Fell in fight ${rec.fight + 1}`} with ${Math.max(p.hp, 0)} HP\n${esc(lines.join("\n"))}</small></div>`;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

function renderBoard(rec) {
  const p = rec.state.player;
  const hl = highlightIndex(rec);

  $("c-title").textContent = rec.done ? (rec.won ? "The run is won" : "The run is lost") : `Turn ${rec.turn}, fight ${rec.fight + 1}`;

  if (rec.done) {
    $("c-situation").textContent = rec.won
      ? `All ${S.meta.fights} fights cleared with ${Math.max(p.hp, 0)} HP left.`
      : `Died in fight ${rec.fight + 1}, ${encounterName(rec.encounter)}.`;
  } else {
    const threats = rec.state.enemies
      .filter((e) => e.hp > 0)
      .map((e) => `${enemyName(e.kind)} will ${intentOf(e, p).words}`);
    const constrict = (p.constrict || []).filter(([slot]) => rec.state.enemies[slot].hp > 0).reduce((t, [, n]) => t + n, 0);
    if (constrict) threats.push(`Constrict will deal ${constrict} when you end the turn`);
    const cover = rec.incoming === 0 ? "No damage is coming this turn." : p.block >= rec.incoming ? `Your ${p.block} block covers all ${rec.incoming}.` : `That is ${rec.incoming} in all; with ${p.block} block, ${rec.incoming - p.block} would get through.`;
    $("c-situation").textContent = `${threats.join("; ")}. ${cover} You have ${p.energy} energy and ${plural(p.hand.length, "card")}.`;
  }

  $("c-agent").textContent = rec.done ? "" : explain(rec, hl);

  const vals = rec.values;
  const maxAbs = vals ? Math.max(1e-9, ...vals.map((v) => Math.abs(v))) : 1;
  // Copies of the same card on the same target are one row; clicking it plays the first copy.
  const groups = new Map();
  rec.legal.forEach((label, i) => {
    const g = groups.get(label) || { first: i, all: [] };
    g.all.push(i);
    groups.set(label, g);
  });
  $("action-list").innerHTML = [...groups.values()]
    .map(({ first, all }) => {
      const v = vals ? Math.max(...all.map((i) => vals[i])) : null;
      const valHtml = v === null ? "<span></span><span></span>" : `<span class="val ${v < 0 ? "neg" : ""}"><i style="--w:${(100 * Math.abs(v)) / maxAbs}%"></i></span><span class="num">${v.toFixed(2)}</span>`;
      const copies = all.length > 1 ? ` <span class="copies">×${all.length}</span>` : "";
      return `<li class="${all.includes(hl) ? "pick" : ""}" data-i="${first}"><span>${esc(describeAction(rec, first))}${copies}</span>${valHtml}</li>`;
    })
    .join("");

  // Log: every change up to the current record, newest at the bottom, current turn emphasized.
  const seq = S.mode === "replay" ? S.frames.slice(0, S.pos + 1) : S.history;
  const items = [{ turn: `Fight 1: ${encounterName(seq[0].encounter)}` }, { turn: "Turn 1" }, `Drew ${seq[0].state.player.hand.map(cardName).join(", ")}.`];
  for (let i = 1; i < seq.length; i++) items.push(...diff(seq[i - 1], seq[i]));
  const log = $("log");
  log.innerHTML = items
    .slice(-40)
    .map((it, i, arr) => (typeof it === "string" ? `<li class="${i === arr.length - 1 ? "now" : ""}">${esc(it)}</li>` : `<li class="turn">${esc(it.turn)}</li>`))
    .join("");
  log.scrollTop = log.scrollHeight;

  $("pos").textContent = S.mode === "replay" && S.frames.length ? `${S.pos + 1} / ${S.frames.length}` : "";
  $("toggle").textContent = S.playing ? "⏸" : "▶";
}

// ---------- hand ----------

function renderHand(rec, opt = {}) {
  const p = rec.state.player;
  const hand = $("hand");
  const held = S.held; // a card in your hand stays picked up across a redraw of the hand
  S.shown = rec;
  S.hover = null;
  S.held = null;
  clearAim();
  if (opt.hidden) {
    hand.innerHTML = "";
    return;
  }
  const hl = highlightIndex(rec);
  const hlAction = hl !== null && hl !== undefined ? rec.actions[hl] : null;
  hand.innerHTML = p.hand
    .map((cid, i) => {
      const pick = hlAction && !hlAction.end && hlAction.hand_index === i;
      return cardHtml(cid, p, pick ? "pick" : "", `data-i="${i}"`);
    })
    .join("");
  refreshHand();
  const regrabbed = held ? regrab(held) : null;
  if (!FX.enabled()) return;
  // Cards that were already in hand slide from where they were; new ones come off the draw pile.
  const pool = (opt.from || []).map((x) => ({ ...x }));
  const fresh = [];
  [...hand.children].forEach((el, i) => {
    if (el === regrabbed) return;
    const queued = el.classList.contains("queued");
    const m = pool.find((x) => !x.used && x.cid === p.hand[i] && x.queued === queued) || pool.find((x) => !x.used && x.cid === p.hand[i]);
    if (m) {
      m.used = true;
      startAt(el, m.transform, 0, 220);
    } else if (opt.deal) fresh.push(el);
  });
  const d = FX.box($("draw"));
  fresh.forEach((el, j) => startAt(el, `translate(${d.cx}px, ${d.cy}px) rotate(-40deg) scale(.15)`, j * 80, 380));
}

function startAt(el, transform, delay, dur) {
  const r = FX.state.rate;
  el.style.transition = "none";
  el.style.transform = transform;
  void el.offsetWidth;
  el.style.transition = `transform ${dur / r}ms cubic-bezier(.2,.8,.3,1) ${delay / r}ms`;
  el.style.transform = "";
  setTimeout(() => (el.style.transition = ""), (dur + delay) / r + 60);
}

const handPositions = () =>
  [...$("hand").children]
    .filter((el) => !el.classList.contains("ghost"))
    .map((el) => ({ cid: el.dataset.cid, queued: el.classList.contains("queued"), transform: getComputedStyle(el).transform }));

// Pick the held card back up in a freshly drawn hand: any unqueued playable copy of it will do.
function regrab(held) {
  const el = [...$("hand").children].find((c) => c.dataset.cid === held.el.dataset.cid && c.classList.contains("playable"));
  if (!el) return null;
  const rec = S.shown;
  const i = parseInt(el.dataset.i, 10);
  S.held = { ...held, el, i, targeted: canTarget(rec, i), target: undefined, homeX: slotOf(el).x };
  el.classList.add("held");
  moveHeld(S.lastPt || { x: held.x0, y: held.y0 });
  return el;
}

function setCard(el, x, y, r, k) {
  el.style.setProperty("--x", `${x}px`);
  el.style.setProperty("--y", `${y}px`);
  el.style.setProperty("--r", `${r}deg`);
  el.style.setProperty("--k", k);
}

// The fan: cards on a shallow arc; the hovered card rises to full size and its neighbours make room.
function slot(i, n) {
  const spread = Math.min(116, 600 / Math.max(n, 1));
  const k = i - (n - 1) / 2;
  return { x: 480 + k * spread, y: HAND_Y + k * k * 2.6, r: k * 3.2 };
}
// The cards in the fan, in order: the hand minus the plays waiting in the queue.
const fanCards = () => [...$("hand").children].filter((el) => !el.classList.contains("queued"));
const slotOf = (el) => {
  const fan = fanCards();
  return slot(Math.max(fan.indexOf(el), 0), fan.length);
};
function layoutHand() {
  const fan = fanCards();
  const n = fan.length;
  const hover = S.held ? -1 : fan.findIndex((el) => parseInt(el.dataset.i, 10) === S.hover);
  fan.forEach((el, i) => {
    el.style.zIndex = "";
    if (el.classList.contains("held")) return;
    let { x, y, r } = slot(i, n);
    let k = 1;
    el.classList.toggle("hover", hover === i);
    if (hover >= 0) {
      if (i === hover) {
        y = HAND_Y - 96;
        r = 0;
        k = 1.25;
      } else x += (i < hover ? -1 : 1) * (44 / (1 + Math.abs(i - hover) * 0.6));
    }
    setCard(el, x, y, r, k);
  });
  // Queued plays wait mid-stage, the next one in front, the later ones fanned out behind it.
  for (const el of $("hand").children) {
    if (!el.classList.contains("queued")) continue;
    const q = parseInt(el.dataset.q, 10) || 0;
    el.classList.remove("hover", "held", "aiming");
    el.style.zIndex = String(29 - q);
    setCard(el, 480 - q * 58, 300 + q * 6, -q * 4, 0.8 - q * 0.04);
  }
}

// ---------- aiming ----------

function drawArrow(a, b, hot) {
  const c = { x: a.x + (b.x - a.x) * 0.1, y: Math.min(a.y, b.y) - Math.abs(b.x - a.x) * 0.25 - 40 };
  const at = (t) => ({
    x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
    y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
  });
  const samples = [];
  let len = 0;
  let last = at(0);
  for (let s = 0; s <= 60; s++) {
    const p = at(s / 60);
    len += Math.hypot(p.x - last.x, p.y - last.y);
    samples.push({ ...p, len });
    last = p;
  }
  const fill = hot ? "#ff4a2a" : "#f3e8cc";
  const parts = [];
  const step = 24;
  for (let d = 10; d < len - 18; d += step) {
    const j = samples.findIndex((s) => s.len >= d);
    const p = samples[j];
    const q = samples[Math.min(j + 1, samples.length - 1)];
    const ang = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
    const s = 0.7 + (0.5 * d) / len;
    parts.push(`<path d="M-7 -9 L6 0 L-7 9 L-3 0 Z" transform="translate(${p.x} ${p.y}) rotate(${ang}) scale(${s})" fill="${fill}" stroke="#1a0a06" stroke-width="2"/>`);
  }
  const e = samples[samples.length - 1];
  const pe = samples[samples.length - 4];
  const ang = (Math.atan2(e.y - pe.y, e.x - pe.x) * 180) / Math.PI;
  parts.push(`<path d="M-16 -17 L16 0 L-16 17 L-8 0 Z" transform="translate(${e.x} ${e.y}) rotate(${ang})" fill="${fill}" stroke="#1a0a06" stroke-width="2.5"/>`);
  $("aim").innerHTML = parts.join("");
}
function clearAim() {
  const aim = $("aim");
  if (aim) aim.innerHTML = "";
  document.querySelectorAll(".creature.targeted").forEach((e) => e.classList.remove("targeted"));
}

const canTarget = (rec, i) => rec.actions.some((a) => a.hand_index === i && a.target !== null);
const actionAt = (rec, i, target) => rec.actions.findIndex((a) => a.hand_index === i && (target === null ? a.target === null : a.target === target));

// Which legal target is under a stage point, if any.
function enemyAt(rec, i, pt) {
  for (const el of $("enemy-side").querySelectorAll(".creature")) {
    const t = parseInt(el.dataset.i, 10);
    if (actionAt(rec, i, t) < 0) continue;
    const b = FX.box(spriteOf(el));
    if (pt.x >= b.x - 20 && pt.x <= b.x + b.w + 20 && pt.y >= b.y - 30 && pt.y <= b.y + b.h + 50) return t;
  }
  return null;
}

function pickUp(el, pt, how) {
  const rec = S.shown;
  const i = parseInt(el.dataset.i, 10);
  const home = slotOf(el);
  S.hover = null;
  S.held = { el, i, how, x0: pt.x, y0: pt.y, targeted: canTarget(rec, i), target: null, homeX: home.x };
  el.classList.add("held");
  el.classList.remove("hover");
  hideTip();
  layoutHand();
  moveHeld(pt);
}

function moveHeld(pt) {
  const h = S.held;
  if (!h) return;
  const rec = S.shown;
  if (h.targeted) {
    setCard(h.el, h.homeX, HAND_Y - 120, 0, 1.12);
    const t = enemyAt(rec, h.i, pt);
    if (t !== h.target) {
      h.target = t;
      document.querySelectorAll(".creature.targeted").forEach((e) => e.classList.remove("targeted"));
      if (t !== null) enemyEl(t).classList.add("targeted");
      const c = S.meta.cards[h.el.dataset.cid];
      h.el.querySelector(".desc > div").innerHTML = cardDesc(c, rec.state.player, t === null ? null : rec.state.enemies[t]);
    }
    drawArrow({ x: h.homeX, y: HAND_Y - 120 - 118 }, pt, t !== null);
  } else {
    setCard(h.el, pt.x, pt.y, 0, 1.05);
    h.el.classList.toggle("aiming", pt.y < PLAY_LINE);
  }
}

function release(pt) {
  const h = S.held;
  if (!h) return;
  const rec = S.shown;
  let ai = -1;
  if (h.targeted) {
    const t = pt ? enemyAt(rec, h.i, pt) : h.target;
    if (t !== null && t !== undefined) ai = actionAt(rec, h.i, t);
  } else if (!pt || pt.y < PLAY_LINE) ai = actionAt(rec, h.i, null);
  if (ai < 0 || !acceptsInput()) return cancelHeld();
  clearAim();
  h.el.classList.remove("aiming", "held");
  S.held = null;
  // The card joins the queue now; it is sent once the plays before it have resolved.
  enqueue({ cid: rec.state.player.hand[h.i], target: rec.actions[ai].target, hint: h.i });
}

function cancelHeld() {
  const h = S.held;
  if (!h) return;
  h.el.classList.remove("held", "aiming");
  const c = S.meta.cards[h.el.dataset.cid];
  h.el.querySelector(".desc > div").innerHTML = cardDesc(c, (S.shown || current()).state.player);
  S.held = null;
  clearAim();
  layoutHand();
}

// ---------- tooltips and piles ----------

function tipsFor(el) {
  if (el.classList.contains("card")) return cardKeywords(S.meta.cards[el.dataset.cid]);
  return el.dataset.tt ? [[el.dataset.tt, el.dataset.td || ""]] : [];
}
function showTip(el) {
  const tips = tipsFor(el);
  const box = $("tip");
  if (!tips.length) return hideTip();
  S.tipEl = el;
  box.innerHTML = tips.map(([t, d]) => `<b>${esc(t)}</b><p>${esc(d)}</p>`).join("");
  box.hidden = false;
  const b = FX.box(el);
  const w = box.offsetWidth;
  const hgt = box.offsetHeight;
  let x = b.x + b.w + 10;
  if (x + w > 950) x = b.x - w - 10;
  const y = Math.max(46, Math.min(640 - hgt - 8, b.y));
  box.style.left = `${Math.max(8, x)}px`;
  box.style.top = `${y}px`;
}
function hideTip() {
  S.tipEl = null;
  const box = $("tip");
  if (box) box.hidden = true;
}

const PILES = {
  draw: ["Draw Pile", "Sorted for reading: the order you will draw them in is hidden."],
  discard: ["Discard Pile", "Shuffled into the draw pile when the draw pile runs out."],
  exhaust: ["Exhausted", "Gone for the rest of this fight."],
};
// The piles of the record on screen, so the list matches the counters beside the hand.
function showPile(which) {
  const rec = S.shown || current();
  if (!rec) return;
  const cards = rec.state.player[which];
  const [t, d] = PILES[which];
  const view = $("pile-view");
  const key = PILE_KEY[which].toUpperCase();
  hideTip();
  view.innerHTML =
    `<h3>${t} (${cards.length})</h3><p>${d}</p>` +
    `<div class="grid">${cards.map((cid) => `<div class="slot">${cardHtml(cid, null)}</div>`).join("") || "<p>Empty.</p>"}</div><p>Click anywhere, ${key} or Esc to close.</p>`;
  view.hidden = false;
  S.pile = which;
}
function closePile() {
  $("pile-view").hidden = true;
  S.pile = null;
}
const pileOpen = () => !$("pile-view").hidden;
// A opens the draw pile, S the discard pile, X the exhaust pile; the same key again closes it.
const PILE_KEY = { draw: "a", discard: "s", exhaust: "x" };
const KEY_PILE = { a: "draw", s: "discard", x: "exhaust" };
function togglePile(which) {
  if (pileOpen() && S.pile === which) return closePile();
  cancelHeld();
  showPile(which);
}

// ---------- transitions ----------

// One record to the next, animated. Each await goes through `w`, which bails out as soon as a
// newer transition (or a jump) starts, so a stale animation never draws over a newer record.
const CANCEL = Symbol("cancel");
let SEQ = 0;
function interrupt() {
  SEQ++;
  FX.skip();
}

const takenAction = (prev) => {
  const i = S.mode === "replay" ? prev.chosen : prev.taken;
  return i !== null && i !== undefined ? prev.actions[i] : null;
};

async function transition(prev, cur) {
  interrupt();
  const my = SEQ;
  const w = async (p) => {
    await p;
    if (my !== SEQ) throw CANCEL;
  };
  renderBoard(cur);
  // Your own board keeps taking input while a play animates (see enqueue); an agent's does not.
  if (S.mode === "play" && !(EMBED && EMBED.control === "agent")) refreshHand();
  else {
    $("end-turn").disabled = true;
    $("hand").querySelectorAll(".playable").forEach((c) => c.classList.remove("playable"));
  }
  try {
    const act = takenAction(prev);
    if (!FX.enabled() || !act || prev.done) {
      renderStage(cur, { hand: { from: handPositions(), deal: true } });
      return;
    }
    if (act.end) await endTurn(prev, cur, w);
    else await playCard(prev, cur, act, w);
  } catch (e) {
    if (e !== CANCEL) throw e;
  }
}

function bump(id) {
  const el = $(id);
  el.classList.remove("bump");
  void el.offsetWidth;
  el.classList.add("bump");
}

async function playCard(prev, cur, act, w) {
  const pp = prev.state.player;
  const cp = cur.state.player;
  const card = S.meta.cards[pp.hand[act.hand_index]];
  const newFight = cur.fight !== prev.fight;
  const handEl = $("hand").children[act.hand_index];
  const userPlayed = S.userPlayed;
  S.userPlayed = false;
  let clone = null;
  if (handEl) {
    clone = FX.cloneCard(handEl);
    handEl.classList.add("ghost");
  }
  const from = handPositions();
  const tEl = act.target !== null ? enemyEl(act.target) : null;
  const pEl = playerEl();

  // An agent's pick shows its aim first, as a player would.
  if (clone && tEl && !userPlayed) {
    const home = slot(act.hand_index, pp.hand.length);
    await w(FX.flyCard(clone, home.x, HAND_Y - 120, { k: 1.12, duration: 160 }));
    const tb = FX.box(spriteOf(tEl));
    tEl.classList.add("targeted");
    drawArrow({ x: home.x, y: HAND_Y - 120 - 118 }, { x: tb.cx, y: tb.cy }, true);
    await w(FX.sleep(340));
    clearAim();
  }
  if (clone) await w(FX.flyCard(clone, 480, 300, { k: 1.15, duration: 200 }));
  drawEnergy(newFight ? cp.energy : spareEnergy(cur));

  if (tEl) {
    FX.lunge(bodyOf(pEl), 46);
    await w(FX.sleep(150));
    const tb = FX.box(spriteOf(tEl));
    const body = bodyOf(tEl);
    (card.vulnerable ? FX.burst : FX.slash)(tb.cx, tb.cy);
    FX.shake(body, 12);
    FX.flash(body);
    const pe = prev.state.enemies[act.target];
    const ce = newFight ? null : cur.state.enemies[act.target];
    let dealt;
    let blocked;
    if (ce) {
      dealt = Math.max(pe.hp, 0) - Math.max(ce.hp, 0);
      blocked = pe.block - ce.block;
    } else {
      // The record after a fight's last kill is the next fight, so work the hit out here.
      const raw = cardDamage(card.damage, pp, pe);
      blocked = Math.min(pe.block, raw);
      const through = raw - blocked;
      dealt = Math.min(pe.hp, pe.slippery > 0 && through > 0 ? 1 : through);
    }
    const y = tb.y + tb.h * 0.35;
    if (dealt > 0) FX.float(tb.cx, y, String(dealt), dealt >= 12 ? "dmg big" : "dmg");
    if (blocked > 0) {
      FX.ring(tb.cx, tb.y + tb.h, "#6aa4d8");
      FX.float(tb.cx + 34, y + 34, dealt > 0 ? String(blocked) : "Blocked", "block");
    }
    if (ce && card.vulnerable && ce.vulnerable > pe.vulnerable) FX.float(tb.cx, y - 44, "Vulnerable", "word debuff", { delay: 260, dx: 1 });
    if (ce && card.vulnerable && ce.artifact < pe.artifact) FX.float(tb.cx, y - 44, "Negated", "word", { delay: 260, dx: 1 });
    setBar(tEl, Math.max(pe.hp - dealt, 0), pe.max_hp, Math.max(pe.block - blocked, 0));
  }
  if (card.block) {
    const pb = FX.box(spriteOf(pEl));
    FX.shieldPop(pb.cx, pb.cy);
    FX.float(pb.cx, pb.y + pb.h * 0.3, `+${cp.block - pp.block}`, "block");
    setBar(pEl, pp.hp, pp.max_hp, cp.block);
  }
  if (clone) {
    if (card.exhaust) FX.burn(clone);
    else {
      const d = FX.box($("discard"));
      FX.flyCard(clone, d.cx, d.cy, { k: 0.15, r: 40, duration: 320, fade: true }).then(() => {
        FX.gone(clone);
        bump("discard");
      });
    }
  }
  await w(FX.sleep(card.draw ? 200 : 300));

  if (newFight) {
    if (tEl) tEl.classList.add("dying");
    await w(FX.sleep(750));
    await victory(prev, cur, w);
    return;
  }
  renderStage(cur, { hand: { from, deal: true }, banner: false });
  const deaths = prev.state.enemies.map((pe, i) => [pe, cur.state.enemies[i], i]).filter(([pe, ce]) => pe.hp > 0 && ce && ce.hp <= 0 && !ce.illusion);
  for (const [, , i] of deaths) enemyEl(i).classList.add("dying");
  if (deaths.length) await w(FX.sleep(750));
  if (cur.done) renderStage(cur, { hand: { from: handPositions() } });
}

async function victory(prev, cur, w) {
  await w(FX.banner(`Victory<small>${esc(encounterName(prev.encounter))} cleared</small>`, "victory", 800));
  renderStage(cur, { enterFrom: 0, hand: { deal: true } });
  const heal = cur.state.player.hp - prev.state.player.hp;
  const relic = $("relics").querySelector(".relic");
  if (relic) relic.classList.add("pulse");
  if (heal > 0) {
    const pb = FX.box(spriteOf(playerEl()));
    FX.float(pb.cx, pb.y + pb.h * 0.3, `+${heal}`, "heal");
  }
  await w(FX.sleep(500));
}

async function endTurn(prev, cur, w) {
  const pp = prev.state.player;
  const cp = cur.state.player;
  const d = FX.box($("discard"));
  const cards = [...$("hand").children];
  let discarded = 0;
  cards.forEach((el, j) => {
    const c = FX.cloneCard(el);
    el.classList.add("ghost");
    if (S.meta.cards[pp.hand[j]].ethereal) FX.burn(c, j * 40);
    else {
      discarded++;
      FX.flyCard(c, d.cx, d.cy, { k: 0.15, r: 30 + j * 6, delay: j * 50, duration: 320, fade: true }).then(() => FX.gone(c));
    }
  });
  await w(FX.sleep(320 + cards.length * 50));
  if (discarded) {
    $("discard").querySelector("b").textContent = pp.discard.length + discarded;
    bump("discard");
  }
  await w(FX.banner("Enemy Turn", "enemy", 420));

  const pEl = playerEl();
  const pBody = bodyOf(pEl);
  let hp = pp.hp;
  let block = pp.block;
  let vulnerable = pp.vulnerable;
  const hitPlayer = (amount, big) => {
    const pb = FX.box(spriteOf(pEl));
    const soak = Math.min(block, amount);
    block -= soak;
    const loss = amount - soak;
    hp -= loss;
    FX.shake(pBody, big ? 14 : 9);
    if (loss > 0) {
      FX.flash(pBody);
      FX.float(pb.cx, pb.y + pb.h * 0.35, String(loss), loss >= 12 ? "dmg big" : "dmg");
    }
    if (soak > 0) {
      FX.ring(pb.cx, pb.y + pb.h, "#6aa4d8");
      FX.float(pb.cx - 34, pb.y + pb.h * 0.55, loss > 0 ? String(soak) : "Blocked", "block");
    }
    setBar(pEl, hp, pp.max_hp, block);
  };

  const constrict = (pp.constrict || []).filter(([s]) => prev.state.enemies[s] && prev.state.enemies[s].hp > 0).reduce((t, [, n]) => t + n, 0);
  if (constrict) {
    const pb = FX.box(spriteOf(pEl));
    FX.ring(pb.cx, pb.cy, "#9aca5a");
    hitPlayer(constrict, false);
    await w(FX.sleep(450));
  }

  for (let i = 0; i < prev.state.enemies.length && hp > 0; i++) {
    const pe = prev.state.enemies[i];
    if (pe.hp <= 0) continue;
    const el = enemyEl(i);
    const body = bodyOf(el);
    const eb = FX.box(spriteOf(el));
    const m = S.meta.enemies[pe.kind].moves[pe.intent];
    const intent = el.querySelector(".intent");
    if (intent) FX.anim(intent, [{ opacity: 1 }, { opacity: 0, transform: "translate(-50%, -14px) scale(1.4)" }], { duration: 260 });
    if (m.damage) {
      FX.lunge(body, -54);
      await w(FX.sleep(170));
      const per = perHit(m, pe, { ...pp, vulnerable });
      for (let h = 0; h < m.hits && hp > 0; h++) {
        const pb = FX.box(spriteOf(pEl));
        FX.slash(pb.cx, pb.cy + (h % 2 ? 20 : -10));
        hitPlayer(per, per >= 12);
        await w(FX.sleep(m.hits > 1 ? 170 : 120));
      }
      await w(FX.sleep(240));
    } else {
      FX.anim(body, [{ transform: "none" }, { transform: "translateY(-14px) scale(1.04)" }, { transform: "none" }], { duration: 360, fill: "none" });
      await w(FX.sleep(200));
    }
    if (m.block) {
      FX.shieldPop(eb.cx, eb.cy);
      FX.float(eb.cx, eb.y + eb.h * 0.3, `+${m.block}`, "block");
    }
    if (m.strength) {
      FX.glow(body, "#ff5a3a");
      FX.float(eb.cx, eb.y + eb.h * 0.2, `Strength +${m.strength}`, "word buff", { dx: 1 });
    }
    const debuffs = [["vulnerable", "Vulnerable"], ["weak", "Weak"], ["frail", "Frail"], ["constrict", "Constricted"], ["tangled", "Tangled"], ["shrink", "Shrunk"]].filter(([k]) => m[k]);
    if (debuffs.length) {
      const pb = FX.box(spriteOf(pEl));
      FX.ring(pb.cx, pb.cy, "#b57bd6");
      FX.float(pb.cx, pb.y + pb.h * 0.15, debuffs.map(([, t]) => t).join(", "), "word debuff", { dx: 1 });
      if (m.vulnerable) vulnerable = Math.max(vulnerable, m.vulnerable);
    }
    for (const [cid, n] of Object.entries(m.add_cards || {})) {
      FX.float(eb.cx, eb.y + eb.h * 0.2, `+${n} ${cardName(cid)}`, "word", { dx: 1 });
      for (let k = 0; k < n; k++) {
        const host = document.createElement("div");
        host.innerHTML = cardHtml(cid, null);
        const c = host.firstChild;
        $("fx").appendChild(c);
        c.style.transform = `translate(${eb.cx}px, ${eb.cy}px) scale(.3)`;
        FX.flyCard(c, d.cx, d.cy, { k: 0.15, r: 20, delay: 120 + k * 90, duration: 420, fade: true }).then(() => FX.gone(c));
      }
      setTimeout(() => bump("discard"), 520 / FX.state.rate);
    }
    if (m.summon) FX.float(eb.cx, eb.y, "Summon", "word", { dx: 1 });
    await w(FX.sleep(m.damage ? 120 : 420));
  }

  if (cur.done && !cur.won) {
    renderStage(cur, { hand: { hidden: true }, banner: false });
    playerEl().classList.add("dying");
    await w(FX.sleep(900));
    renderStage(cur, { hand: { hidden: true } });
    return;
  }
  renderStage(cur, { hand: { hidden: true }, enterFrom: prev.state.enemies.length });
  if (cp.draw.length > pp.draw.length) bump("draw");
  await w(FX.banner("Player Turn", "", 360));
  renderHand(cur, { deal: true });
}

// ---------- show a record ----------

async function render(animate = false, prev = null) {
  const rec = current();
  if (!rec) return;
  if (animate && prev) return transition(prev, rec);
  interrupt();
  renderStage(rec);
  renderBoard(rec);
}

// ---------- replay ----------

// Seeds start at the evaluation range and load a page at a time; each summary is a full run
// the server plays on request.
const EVAL_SEED_START = 100000;
const PAGE = 50;

async function loadSeeds(more = false) {
  const start = more ? EVAL_SEED_START + S.replays.length : EVAL_SEED_START;
  const page = await api(`/api/replays?agent=${encodeURIComponent(S.replayAgent)}&start=${start}&count=${PAGE}`);
  S.replays = more ? S.replays.concat(page) : page;
  renderSeeds();
}

async function loadReplays() {
  const sel = $("replay-agent");
  sel.innerHTML = S.meta.agents.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join("");
  S.replayAgent = S.meta.agents.includes("greedy") ? "greedy" : S.meta.agents[0];
  sel.value = S.replayAgent;
  await loadSeeds();
  if (S.replaySeed === null && S.replays.length) await loadReplay(S.replays[0].seed);
}

function renderSeeds() {
  $("seed-list").innerHTML =
    S.replays
      .map((s) => {
        const mark = s.cleared ? `<span class="ok">won, ${s.final_hp} HP</span>` : `<span class="ko">lost</span>`;
        return `<div class="${s.seed === S.replaySeed ? "active" : ""}" data-seed="${s.seed}"><span>${s.seed}</span>${mark}</div>`;
      })
      .join("") + `<div class="more" data-more="1">Show ${PAGE} more seeds</div>`;
}

async function loadReplay(seed) {
  stop();
  S.frames = await api(`/api/replay?agent=${encodeURIComponent(S.replayAgent)}&seed=${seed}`);
  S.replaySeed = seed;
  S.pos = 0;
  S.target = 0;
  renderSeeds();
  interrupt();
  renderStage(current(), { enterFrom: 0, hand: { deal: true } });
  renderBoard(current());
}

// One step forward animates; any other jump draws the record at once.
async function seek(pos) {
  if (!S.frames.length) return;
  const old = S.pos;
  S.pos = Math.max(0, Math.min(S.frames.length - 1, pos));
  FX.state.rate = S.playing ? Math.max(1, S.speed) : 1;
  if (S.pos === old + 1) await render(true, S.frames[old]);
  else render();
}

function stop() {
  S.playing = false;
  $("toggle").textContent = "▶";
}

async function start() {
  if (!S.frames.length) return;
  if (S.pos >= S.frames.length - 1) {
    S.pos = 0;
    render();
  }
  S.playing = true;
  $("toggle").textContent = "⏸";
  const run = ++S.playRun;
  while (S.playing && run === S.playRun && S.pos < S.frames.length - 1) {
    await seek(S.pos + 1);
    await new Promise((r) => setTimeout(r, 500 / S.speed));
  }
  if (run === S.playRun) stop();
}

// ---------- play ----------

// A live game is its seed, its agent and the legal-action indices taken so far. The server keeps
// nothing: every request sends the whole list and gets back the records after the last move.
async function live(actions, auto, rate = 1) {
  if (S.busy) return;
  S.busy = true;
  const run = S.live;
  let failed = null;
  try {
    const before = current();
    const res = await api("/api/live", { seed: run.seed, agent: run.agent, actions, auto });
    if (run !== S.live) return; // a new run started while this one was asked for
    S.live.actions = res.actions;
    const fresh = !actions.length && !auto;
    // With no moves sent, the records start at the opening decision, so they replace the history.
    // With auto, the server first repeats the decision we are already on; skip that copy.
    const records = auto ? res.records.slice(1) : res.records;
    S.history = fresh ? records : S.history.concat(records);
    S.history.forEach((rec, k) => (rec.taken = S.live.actions[k]));
    const rec = current();
    if (!rec.state.enemies[S.target] || rec.state.enemies[S.target].hp <= 0) S.target = Math.max(0, rec.state.enemies.findIndex((e) => e.hp > 0));
    if (fresh) {
      interrupt();
      renderStage(rec, { enterFrom: 0, hand: { deal: true } });
      renderBoard(rec);
      return;
    }
    // An agent's own board (watch and versus) plays at the page's chosen speed.
    FX.state.rate = auto === "fight" ? 3 : EMBED && EMBED.control === "agent" ? S.turnRate : rate;
    let prev = before;
    for (const r of records) {
      await transition(prev, r);
      prev = r;
    }
  } catch (err) {
    failed = err.message || String(err);
    throw err;
  } finally {
    S.busy = false;
    if (EMBED) report(failed);
  }
}

// ---------- embedded in the versus page ----------

// `error` is the message of the request that just failed, if one did. The page stops driving
// this board until the user retries, so a failing server is not asked again in a loop.
function report(error = null) {
  parent.postMessage({ evt: "records", side: EMBED.side, records: S.history, busy: S.busy, error }, location.origin);
}

async function onCommand(m) {
  if (m.cmd === "new") {
    S.mode = "play";
    S.advise = !!m.advise;
    await startRun(m.seed, m.agent);
  } else if (m.cmd === "key") {
    onKey({ key: m.key, target: document.body, preventDefault() {} });
  } else if (m.cmd === "turn" || m.cmd === "step") {
    // "turn": the agent plays until it ends its turn; "step": one decision.
    while (S.busy) await new Promise((r) => setTimeout(r, 80));
    const rec = current();
    if (!rec || rec.done) return report();
    if (m.cmd === "turn") await live(S.live.actions, "turn");
    else await live(S.live.actions.concat([rec.suggestion]));
  } else if (m.cmd === "back") {
    // Undo the last decision: the earlier records are already here, so nothing is fetched.
    // Queued plays resolve first, so what is undone is the last play actually made.
    S.lock = true;
    cancelHeld();
    await waitIdle();
    S.lock = false;
    if (S.history.length > 1) {
      S.history.pop();
      S.live.actions.pop();
      S.history.forEach((rec, k) => (rec.taken = S.live.actions[k]));
      render();
    }
    report();
  } else if (m.cmd === "advise") {
    S.advise = !!m.on;
    if (current()) render();
  } else if (m.cmd === "rate") {
    S.turnRate = m.rate;
  }
}

// A new run drops whatever is queued from the old one and waits for its request to settle.
async function startRun(seed, agent) {
  S.gen++;
  S.queue = [];
  S.lock = true;
  cancelHeld();
  interrupt();
  try {
    await waitIdle();
    S.live = { seed, agent, actions: [] };
    S.history = [];
    S.shown = null;
    S.target = 0;
    await live([]);
  } finally {
    S.lock = false;
    if (S.shown) refreshHand();
  }
}

const newRun = () => startRun(Math.max(0, parseInt($("play-seed").value || "0", 10) || 0), $("play-agent").value);

async function agentFinishesFight() {
  if (!acceptsInput()) return;
  S.lock = true;
  cancelHeld();
  try {
    await waitIdle();
    if (current() && !current().done) await live(S.live.actions, "fight");
  } finally {
    S.lock = false;
    if (S.shown) refreshHand();
  }
}

// ---------- wiring ----------

function setMode(mode) {
  stop();
  cancelHeld();
  S.mode = mode;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === mode));
  $("mode-replay").hidden = mode !== "replay";
  $("mode-play").hidden = mode !== "play";
  if (mode === "play" && !S.history.length) newRun();
  else render();
}

function fitStage() {
  const wrap = $("stage-wrap");
  const s = Math.min(1.6, wrap.clientWidth / 960);
  $("stage").style.setProperty("--s", s);
  wrap.style.height = `${Math.round(640 * s)}px`;
}

function wireStage() {
  const stage = $("stage");
  const pt = (e) => FX.toStage(e.clientX, e.clientY);

  stage.addEventListener("pointerdown", (e) => {
    S.lastPt = pt(e);
    if (pileOpen()) return closePile();
    const h = S.held;
    if (h && h.how === "click") {
      // A picked-up card resolves on the next click: on a target (or above the hand) it is played.
      if (e.button !== 0) return cancelHeld();
      const card = e.target.closest(".card.playable");
      if (card && card !== h.el && !h.targeted) {
        cancelHeld();
        return pickUp(card, pt(e), "drag");
      }
      return release(pt(e));
    }
    if (e.button !== 0) return;
    const card = e.target.closest("#hand .card.playable");
    if (card && acceptsInput()) {
      e.preventDefault();
      pickUp(card, pt(e), "drag");
      return;
    }
    const tile = e.target.closest("#enemy-side .creature");
    if (tile && S.mode === "play") S.target = parseInt(tile.dataset.i, 10);
  });
  document.addEventListener("pointermove", (e) => {
    if (stage.contains(e.target)) S.lastPt = pt(e);
    if (S.held) return moveHeld(pt(e));
    if (!e.target.closest || !stage.contains(e.target)) {
      if (S.hover !== null) {
        S.hover = null;
        layoutHand();
      }
      return hideTip();
    }
    const card = e.target.closest("#hand .card");
    const i = card ? parseInt(card.dataset.i, 10) : null;
    if (i !== S.hover) {
      S.hover = i;
      layoutHand();
    }
    const t = pileOpen() ? null : e.target.closest("[data-tt], #hand .card");
    if (t !== S.tipEl) t ? showTip(t) : hideTip();
  });
  document.addEventListener("pointerup", (e) => {
    const h = S.held;
    if (!h || h.how !== "drag") return;
    const p = pt(e);
    if (Math.hypot(p.x - h.x0, p.y - h.y0) < 8) h.how = "click";
    else release(p);
  });
  stage.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    cancelHeld();
  });
  $("draw").addEventListener("click", () => showPile("draw"));
  $("discard").addEventListener("click", () => showPile("discard"));
  $("exhaust").addEventListener("click", () => showPile("exhaust"));
  $("end-turn").addEventListener("click", endTurnNow);
}

// The first living enemy this card can hit, preferring the one last clicked.
const defaultTarget = (rec, i) => (actionAt(rec, i, S.target) >= 0 ? S.target : rec.actions.find((a) => a.hand_index === i && a.target !== null).target);

// Play-mode keys: 1-9 and 0 pick up the n-th card of the fan, Enter plays it on the chosen
// target, E ends the turn (after any queued plays), Esc puts the card back.
function playKey(e) {
  if (e.key === "Escape") return cancelHeld();
  if (!acceptsInput()) return;
  const rec = S.shown;
  if (e.key === "e" || e.key === "E") return endTurnNow();
  if (e.key === "Enter" && S.held) {
    e.preventDefault();
    if (S.held.targeted && (S.held.target === null || S.held.target === undefined)) S.held.target = defaultTarget(rec, S.held.i);
    return release(null);
  }
  if (/^[0-9]$/.test(e.key)) {
    const k = e.key === "0" ? 9 : parseInt(e.key, 10) - 1;
    const card = fanCards()[k];
    cancelHeld();
    if (!card || !card.classList.contains("playable")) return;
    const i = parseInt(card.dataset.i, 10);
    pickUp(card, { x: slotOf(card).x, y: HAND_Y }, "click");
    if (S.held.targeted) {
      const tb = FX.box(spriteOf(enemyEl(defaultTarget(rec, i))));
      moveHeld({ x: tb.cx, y: tb.cy });
    } else moveHeld({ x: 480, y: 300 });
  }
}

const typing = (el) => !!el && (el.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName));

// Every key the board takes; the page forwards keys pressed outside the board's frame here too.
function onKey(e) {
  if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
  const pile = KEY_PILE[e.key.toLowerCase()];
  if (pile && current()) return togglePile(pile);
  if (pileOpen()) {
    if (e.key === "Escape") closePile();
    return; // the open list covers the stage: no other key acts behind it
  }
  if (S.mode === "play") return playKey(e);
  if (e.key === "ArrowLeft") (stop(), seek(S.pos - 1));
  else if (e.key === "ArrowRight") (stop(), seek(S.pos + 1));
  else if (e.key === " ") {
    e.preventDefault();
    S.playing ? stop() : start();
  } else if (e.key === "Home") (stop(), seek(0));
  else if (e.key === "End") (stop(), seek(S.frames.length - 1));
}

async function main() {
  fitStage();
  new ResizeObserver(fitStage).observe($("stage-wrap"));
  $("scene").innerHTML = ART.SCENE;
  S.meta = await api("/api/meta");
  $("play-agent").innerHTML = S.meta.agents.map((a) => `<option value="${esc(a)}" ${a === "greedy" ? "selected" : ""}>${esc(a)}</option>`).join("");

  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => setMode(t.dataset.mode)));
  $("replay-agent").addEventListener("change", async (e) => {
    S.replayAgent = e.target.value;
    const seed = S.replaySeed;
    await loadSeeds();
    await loadReplay(seed ?? EVAL_SEED_START);
  });
  $("seed-list").addEventListener("click", (e) => {
    if (e.target.closest("[data-more]")) return loadSeeds(true);
    const row = e.target.closest("[data-seed]");
    if (row) loadReplay(parseInt(row.dataset.seed, 10));
  });
  $("first").addEventListener("click", () => (stop(), seek(0)));
  $("prev").addEventListener("click", () => (stop(), seek(S.pos - 1)));
  $("next").addEventListener("click", () => (stop(), seek(S.pos + 1)));
  $("last").addEventListener("click", () => (stop(), seek(S.frames.length - 1)));
  $("toggle").addEventListener("click", () => (S.playing ? stop() : start()));
  $("speed").addEventListener("input", (e) => {
    S.speed = parseFloat(e.target.value);
    $("speed-val").textContent = `${S.speed}`;
  });
  document.addEventListener("keydown", onKey);

  $("new-run").addEventListener("click", newRun);
  $("advise").addEventListener("change", (e) => {
    S.advise = e.target.checked;
    if (S.mode === "play") render();
  });
  $("agent-step").addEventListener("click", () => current() && playIndex(current().suggestion));
  $("agent-fight").addEventListener("click", agentFinishesFight);
  $("action-list").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li && S.mode === "play") playIndex(parseInt(li.dataset.i, 10));
  });
  wireStage();

  if (EMBED) {
    document.body.classList.add("embed", `control-${EMBED.control}`);
    S.mode = "play";
    window.addEventListener("message", (e) => {
      // A failed request has already reached the page through report().
      if (e.origin === location.origin && e.source === parent && e.data && e.data.cmd) onCommand(e.data).catch(console.warn);
    });
    parent.postMessage({ evt: "ready", side: EMBED.side }, location.origin);
    return;
  }
  await loadReplays();
}

main().catch((err) => {
  $("c-title").textContent = "Could not load";
  $("c-situation").textContent = err.message;
});
