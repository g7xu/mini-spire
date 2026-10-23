// The stage is a function of one decision record; the board is a function of the record plus
// the one before it (to say what changed). Replay walks the records of a seed; play asks the
// server for the next record after each action.

const $ = (id) => document.getElementById(id);
const api = async (path, body) => {
  const res = await fetch(path, body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  if (res.status === 401) {
    location.href = "/login";
    throw new Error("signed out");
  }
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || res.statusText);
  return json;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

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
  advise: true,
  target: 0,
};

const ICON = {
  attack: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 20l5-5M6 14l4 4M9 11l8-8 4 0 0 4-8 8-4-4z"/></svg>',
  defend: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z"/></svg>',
  buff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 20V5M6 11l6-6 6 6"/></svg>',
  debuff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 4v15M6 13l6 6 6-6"/></svg>',
  status: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>',
  summon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/></svg>',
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

const cardText = (c) => {
  if (c.unplayable) return "Unplayable." + (c.ethereal ? " Ethereal." : "");
  const parts = [];
  if (c.damage) parts.push(`Deal ${c.damage} damage.`);
  if (c.block) parts.push(`Gain ${c.block} Block.`);
  if (c.vulnerable) parts.push(`Apply ${c.vulnerable} Vulnerable.`);
  if (c.draw) parts.push(`Draw ${plural(c.draw, "card")}.`);
  if (c.exhaust) parts.push("Exhaust.");
  return parts.join(" ");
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

// ---------- render ----------

function renderStage(rec) {
  const st = rec.state;
  const p = st.player;
  const hl = highlightIndex(rec);
  const hlAction = hl !== null && hl !== undefined ? rec.actions[hl] : null;
  const live = S.mode === "play" && !rec.done;

  $("top-left").innerHTML = `<b>Ironclad</b> &nbsp; HP ${Math.max(p.hp, 0)}/${p.max_hp}`;
  $("top-mid").innerHTML = `Fight <b>${rec.fight + 1}</b> of ${S.meta.fights} &nbsp; ${esc(encounterName(rec.encounter))}`;
  $("top-right").innerHTML = `Turn <b>${rec.turn}</b> &nbsp; ${S.mode === "replay" ? `${esc(rec.agent)} · seed ${rec.seed}` : `seed ${rec.seed}`}`;

  const statuses = (c) => {
    const out = [];
    const chip = (cls, text, title) => out.push(`<span class="status ${cls}" title="${esc(title)}">${text}</span>`);
    if (c.strength) chip("str", `Strength ${c.strength}`, "Adds to every hit of its attacks.");
    if (c.vulnerable) chip("vuln", `Vulnerable ${c.vulnerable}`, "Takes 50% more attack damage.");
    if (c.weak) chip("weak", `Weak ${c.weak}`, "Deals 25% less attack damage.");
    if (c.frail) chip("frail", `Frail ${c.frail}`, "Gains 25% less block from cards.");
    if (c.tangled) chip("tangled", `Tangled ${c.tangled}`, "Attacks cost 1 more energy.");
    const constrict = (c.constrict || []).reduce((t, [, n]) => t + n, 0);
    if (constrict) chip("constrict", `Constrict ${constrict}`, "Takes this much damage at the end of each turn.");
    if (c.shrink_from !== undefined && c.shrink_from !== null) chip("shrink", "Shrunk", "Attacks deal 30% less.");
    if (c.artifact) chip("artifact", `Artifact ${c.artifact}`, "Negates the next debuff.");
    if (c.slippery) chip("slippery", `Slippery ${c.slippery}`, "The next hit that would cost HP costs 1.");
    if (c.minion) chip("minion", "Minion", "Leaves when its leader dies; killing it does not end the fight.");
    return `<div class="statuses">${out.join("")}</div>`;
  };
  const vitals = (c) =>
    `<div class="vitals"><span class="shield ${c.block ? "on" : ""}">${c.block}</span>` +
    `<div class="hpbar"><i style="--w:${Math.max(0, (100 * c.hp) / c.max_hp)}%"></i><span>${Math.max(c.hp, 0)} / ${c.max_hp}</span></div></div>`;

  $("player-side").innerHTML =
    `<div class="creature"><div class="figure ironclad"><i></i></div>${vitals(p)}${statuses(p)}</div>`;

  $("enemy-side").classList.toggle("crowd", st.enemies.length >= 3);
  $("enemy-side").innerHTML = st.enemies
    .map((e, i) => {
      const dead = e.hp <= 0;
      const down = dead && e.illusion;
      const intent = dead
        ? down
          ? `<div class="intent down">revives next round</div>`
          : ""
        : (() => {
            const it = intentOf(e, p);
            return `<div class="intent ${it.kind}" title="${esc(it.name)}">${ICON[it.kind]}<span>${esc(it.label || it.name)}</span></div>`;
          })();
      const selectable = live && st.enemies.filter((x) => x.hp > 0).length > 1;
      const cls = ["creature", dead ? (down ? "down" : "dead") : "", selectable && i === S.target && !dead ? "selected" : ""].join(" ");
      return `<div class="${cls}" data-i="${i}"><div class="figure ${esc(e.kind)}">${intent}<i></i></div>${vitals(e)}${statuses(e)}<div class="name">${esc(enemyName(e.kind))}</div></div>`;
    })
    .join("");

  const orb = $("energy");
  orb.innerHTML = `<b>${p.energy}</b><small>/${S.meta.player.energy}</small>`;
  orb.classList.toggle("empty", p.energy === 0);
  $("draw").innerHTML = `<b>${p.draw.length}</b><span>Draw</span>`;
  $("discard").innerHTML = `<b>${p.discard.length}</b><span>Discard</span>`;
  $("exhaust").innerHTML = `<b>${p.exhaust.length}</b><span>Exhaust</span>`;
  $("exhaust").hidden = p.exhaust.length === 0;

  const n = p.hand.length;
  $("hand").innerHTML = p.hand
    .map((cid, i) => {
      const c = S.meta.cards[cid];
      const ai = actionForCard(rec, i);
      const playable = live && ai >= 0;
      const pick = hlAction && hlAction.hand_index === i;
      const cls = ["card", c.type, playable ? "playable" : live ? "unplayable" : "", pick ? "pick" : ""].join(" ");
      const k = i - (n - 1) / 2;
      const style = `transform: rotate(${k * 3.5}deg) translateY(${Math.abs(k) * 5}px)`;
      const cost = c.unplayable ? "" : `<span class="cost">${c.cost + (p.tangled > 0 && c.type === "attack" ? 1 : 0)}</span>`;
      return `<div class="${cls}" data-i="${i}" style="${style}">${cost}<div class="title">${esc(c.name)}</div><div class="art"></div><div class="text">${esc(cardText(c))}</div><div class="kind">${c.type}</div></div>`;
    })
    .join("");

  const endBtn = $("end-turn");
  endBtn.disabled = !live;
  endBtn.classList.toggle("pick", !!(hlAction && hlAction.end));

  const banner = $("banner");
  if (rec.done) {
    const lines = rec.results.map((r) => `${encounterName(r.encounter)}: lost ${r.hp_lost} HP in ${r.turns} turns`);
    banner.className = `banner ${rec.won ? "won" : "lost"}`;
    banner.innerHTML = `<div>${rec.won ? "Run won" : "Run lost"} with ${Math.max(p.hp, 0)} HP<small>${esc(lines.join("\n"))}</small></div>`;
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

function render() {
  const rec = current();
  if (!rec) return;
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
  render();
}

function seek(pos) {
  if (!S.frames.length) return;
  S.pos = Math.max(0, Math.min(S.frames.length - 1, pos));
  render();
  if (S.playing && S.pos === S.frames.length - 1) stop();
}

function stop() {
  S.playing = false;
  if (S.timer) clearInterval(S.timer);
  S.timer = null;
  $("toggle").textContent = "▶";
}

function start() {
  if (!S.frames.length) return;
  if (S.pos >= S.frames.length - 1) S.pos = -1;
  S.playing = true;
  S.timer = setInterval(() => seek(S.pos + 1), 1000 / S.speed);
  $("toggle").textContent = "⏸";
}

// ---------- play ----------

// A live game is its seed, its agent and the legal-action indices taken so far. The server keeps
// nothing: every request sends the whole list and gets back the records after the last move.
async function live(actions, auto) {
  if (S.busy) return;
  S.busy = true;
  try {
    const res = await api("/api/live", { seed: S.live.seed, agent: S.live.agent, actions, auto });
    S.live.actions = res.actions;
    // With no moves sent, the records start at the opening decision, so they replace the history.
    S.history = actions.length ? S.history.concat(res.records) : res.records;
    S.history.forEach((rec, k) => (rec.taken = S.live.actions[k]));
    const rec = current();
    if (!rec.state.enemies[S.target] || rec.state.enemies[S.target].hp <= 0) S.target = 0;
    render();
  } finally {
    S.busy = false;
  }
}

async function newRun() {
  const seed = Math.max(0, parseInt($("play-seed").value || "0", 10) || 0);
  S.live = { seed, agent: $("play-agent").value, actions: [] };
  S.history = [];
  S.target = 0;
  await live([]);
}

async function playAction(i) {
  const rec = current();
  if (!S.live || !rec || rec.done || i === null || i === undefined) return;
  await live(S.live.actions.concat([i]));
}

async function agentFinishesFight() {
  if (!S.live || !current() || current().done) return;
  await live(S.live.actions, "fight");
}

// ---------- wiring ----------

function setMode(mode) {
  stop();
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

async function main() {
  fitStage();
  new ResizeObserver(fitStage).observe($("stage-wrap"));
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
  $("sign-out").hidden = !S.meta.auth;
  $("first").addEventListener("click", () => seek(0));
  $("prev").addEventListener("click", () => seek(S.pos - 1));
  $("next").addEventListener("click", () => seek(S.pos + 1));
  $("last").addEventListener("click", () => seek(S.frames.length - 1));
  $("toggle").addEventListener("click", () => (S.playing ? stop() : start()));
  $("speed").addEventListener("input", (e) => {
    S.speed = parseFloat(e.target.value);
    $("speed-val").textContent = `${S.speed}`;
    if (S.playing) {
      stop();
      start();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (S.mode !== "replay" || e.target.tagName === "INPUT") return;
    if (e.key === "ArrowLeft") seek(S.pos - 1);
    else if (e.key === "ArrowRight") seek(S.pos + 1);
    else if (e.key === " ") {
      e.preventDefault();
      S.playing ? stop() : start();
    } else if (e.key === "Home") seek(0);
    else if (e.key === "End") seek(S.frames.length - 1);
  });

  $("new-run").addEventListener("click", newRun);
  $("advise").addEventListener("change", (e) => {
    S.advise = e.target.checked;
    if (S.mode === "play") render();
  });
  $("agent-step").addEventListener("click", () => current() && playAction(current().suggestion));
  $("agent-fight").addEventListener("click", agentFinishesFight);
  $("hand").addEventListener("click", (e) => {
    const card = e.target.closest(".card.playable");
    if (!card || S.mode !== "play") return;
    const ai = actionForCard(current(), parseInt(card.dataset.i, 10));
    if (ai >= 0) playAction(ai);
  });
  $("end-turn").addEventListener("click", () => {
    const rec = current();
    if (S.mode !== "play" || !rec) return;
    const ai = rec.actions.findIndex((a) => a.end);
    if (ai >= 0) playAction(ai);
  });
  $("enemy-side").addEventListener("click", (e) => {
    const tile = e.target.closest(".creature");
    if (!tile) return;
    S.target = parseInt(tile.dataset.i, 10);
    render();
  });
  $("action-list").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li && S.mode === "play") playAction(parseInt(li.dataset.i, 10));
  });

  await loadReplays();
}

main().catch((err) => {
  $("c-title").textContent = "Could not load";
  $("c-situation").textContent = err.message;
});
