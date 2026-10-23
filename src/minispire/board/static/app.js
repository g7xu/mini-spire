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
  session: null,
  history: [], // play mode: records so far, last is current
  advise: true,
  target: 0,
};

const ICON = {
  attack: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 20l5-5M6 14l4 4M9 11l8-8 4 0 0 4-8 8-4-4z"/></svg>',
  defend: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z"/></svg>',
  buff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 20V5M6 11l6-6 6 6"/></svg>',
  debuff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 4v15M6 13l6 6 6-6"/></svg>',
};

// ---------- rules the page needs to narrate (mirrors the engine's numbers) ----------

const current = () => (S.mode === "replay" ? S.frames[S.pos] : S.history[S.history.length - 1]);
const previous = () => (S.mode === "replay" ? S.frames[S.pos - 1] : S.history[S.history.length - 2]);

const enemyName = (kind) => S.meta.enemies[kind].name;
const cardName = (cid) => S.meta.cards[cid].name;

const intentOf = (enemy, player) => {
  const m = S.meta.enemies[enemy.kind].moves[enemy.intent];
  let kind = m.type === "attack" ? "attack" : m.type === "buff" ? "buff" : m.type === "debuff" ? "debuff" : "defend";
  if (m.type === "attack" && m.block) kind = "attack";
  let per = 0;
  if (m.damage) {
    per = m.damage + enemy.strength;
    if (player.vulnerable > 0) per = Math.floor(per * 1.5);
  }
  const bits = [];
  if (m.damage) bits.push(`${per}${m.hits > 1 ? `×${m.hits}` : ""}`);
  if (m.block) bits.push(`+${m.block} block`);
  if (m.strength) bits.push(`+${m.strength} strength`);
  if (m.vulnerable) bits.push(`${m.vulnerable} vulnerable`);
  if (m.shrink) bits.push("shrink");
  const words = [];
  if (m.damage) words.push(`hit for ${per}${m.hits > 1 ? ` twice` : ""}`);
  if (m.block) words.push(`gain ${m.block} block`);
  if (m.strength) words.push(`gain ${m.strength} strength`);
  if (m.vulnerable) words.push(`make you vulnerable for ${m.vulnerable} turns`);
  if (m.shrink) words.push("shrink your attacks by 30%");
  return { kind, name: m.name, label: bits.join(" "), words: words.join(" and "), total: per * m.hits };
};

const cardText = (c) => {
  const parts = [];
  if (c.damage) parts.push(`Deal ${c.damage} damage.`);
  if (c.block) parts.push(`Gain ${c.block} Block.`);
  if (c.vulnerable) parts.push(`Apply ${c.vulnerable} Vulnerable.`);
  return parts.join(" ");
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
  const e = rec.state.enemies[a.target];
  const blocked = rec.incoming === 0 ? "nothing is attacking this turn" : p.block >= rec.incoming ? `block ${p.block} already covers the incoming ${rec.incoming}` : "no Defend is left to play";
  if (cid === "bash") return `${who} plays ${what}: ${blocked}, so it Bashes the biggest enemy to make it vulnerable.`;
  const dmg = Math.floor((6 + p.strength) * (p.shrink_from !== null ? 0.7 : 1) * (e.vulnerable > 0 ? 1.5 : 1));
  if (dmg >= e.hp + e.block) return `${who} plays ${what}: ${dmg} damage finishes it.`;
  return `${who} plays ${what}: ${blocked}, no Bash in hand, so it Strikes for ${dmg}.`;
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
    out.push({ turn: `Fight ${cur.fight + 1}: ${enemyName(cur.encounter)}` });
    out.push(`Won against ${enemyName(r.encounter)} in ${r.turns} turns, losing ${r.hp_lost} HP. Burning Blood heals 6, to ${cp.hp}.`);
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
      if (ce.vulnerable > pe.vulnerable) line += `, now vulnerable for ${ce.vulnerable} turns`;
      if (ce.hp <= 0) line += ". It dies";
    }
    if (card.block) line += `: block ${pp.block} → ${cp.block}`;
    out.push(line + ".");
    return out;
  }
  if (act && act.end) {
    prev.state.enemies.forEach((pe, i) => {
      if (pe.hp <= 0) return;
      const intent = intentOf(pe, pp);
      const ce = cur.state.enemies[i];
      let line = `${enemyName(pe.kind)} uses ${intent.name}`;
      if (intent.total) {
        const taken = pp.hp - cp.hp;
        const blocked = Math.min(pp.block, intent.total);
        line += `: ${intent.total} damage, ${blocked} blocked, you lose ${Math.max(taken, 0)} HP`;
      }
      if (ce && ce.strength > pe.strength) line += `: strength ${pe.strength} → ${ce.strength}`;
      if (ce && ce.block > 0 && ce.block !== pe.block) line += `: gains ${ce.block} block`;
      if (cp.vulnerable > pp.vulnerable) line += `: you are vulnerable for ${cp.vulnerable} turns`;
      if (cp.shrink_from !== null && pp.shrink_from === null) line += ": your attacks are shrunk by 30%";
      out.push(line + ".");
    });
    if (!cur.done) {
      out.push({ turn: `Turn ${cur.turn}` });
      out.push(`Drew ${cp.hand.length}: ${cp.hand.map(cardName).join(", ")}. Energy back to ${cp.energy}, block reset.`);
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
  $("top-mid").innerHTML = `Fight <b>${rec.fight + 1}</b> of ${S.meta.fights} &nbsp; ${esc(enemyName(rec.encounter))}`;
  $("top-right").innerHTML = `Turn <b>${rec.turn}</b> &nbsp; ${S.mode === "replay" ? `${esc(rec.agent)} · seed ${rec.seed}` : `seed ${rec.seed}`}`;

  const statuses = (c) => {
    const out = [];
    if (c.strength) out.push(`<span class="status str">Strength ${c.strength}</span>`);
    if (c.vulnerable) out.push(`<span class="status vuln">Vulnerable ${c.vulnerable}</span>`);
    if (c.shrink_from !== undefined && c.shrink_from !== null) out.push(`<span class="status shrink">Shrunk</span>`);
    return `<div class="statuses">${out.join("")}</div>`;
  };
  const vitals = (c) =>
    `<div class="vitals"><span class="shield ${c.block ? "on" : ""}">${c.block}</span>` +
    `<div class="hpbar"><i style="--w:${Math.max(0, (100 * c.hp) / c.max_hp)}%"></i><span>${Math.max(c.hp, 0)} / ${c.max_hp}</span></div></div>`;

  $("player-side").innerHTML =
    `<div class="creature"><div class="figure ironclad"><i></i></div>${vitals(p)}${statuses(p)}</div>`;

  $("enemy-side").innerHTML = st.enemies
    .map((e, i) => {
      const dead = e.hp <= 0;
      const intent = dead ? "" : (() => {
        const it = intentOf(e, p);
        return `<div class="intent ${it.kind}" title="${esc(it.name)}">${ICON[it.kind]}<span>${esc(it.label || it.name)}</span></div>`;
      })();
      const selectable = live && st.enemies.filter((x) => x.hp > 0).length > 1;
      const cls = ["creature", dead ? "dead" : "", selectable && i === S.target && !dead ? "selected" : ""].join(" ");
      return `<div class="${cls}" data-i="${i}"><div class="figure ${esc(e.kind)}">${intent}<i></i></div>${vitals(e)}${statuses(e)}<div class="name">${esc(enemyName(e.kind))}</div></div>`;
    })
    .join("");

  const orb = $("energy");
  orb.innerHTML = `<b>${p.energy}</b><small>/${S.meta.player.energy}</small>`;
  orb.classList.toggle("empty", p.energy === 0);
  $("draw").innerHTML = `<b>${p.draw.length}</b><span>Draw</span>`;
  $("discard").innerHTML = `<b>${p.discard.length}</b><span>Discard</span>`;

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
      return `<div class="${cls}" data-i="${i}" style="${style}"><span class="cost">${c.cost}</span><div class="title">${esc(c.name)}</div><div class="art"></div><div class="text">${esc(cardText(c))}</div><div class="kind">${c.type}</div></div>`;
    })
    .join("");

  const endBtn = $("end-turn");
  endBtn.disabled = !live;
  endBtn.classList.toggle("pick", !!(hlAction && hlAction.end));

  const banner = $("banner");
  if (rec.done) {
    const lines = rec.results.map((r) => `${enemyName(r.encounter)}: lost ${r.hp_lost} HP in ${r.turns} turns`);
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
      : `Died in fight ${rec.fight + 1} against ${enemyName(rec.encounter)}.`;
  } else {
    const threats = rec.state.enemies
      .filter((e) => e.hp > 0)
      .map((e) => `${enemyName(e.kind)} will ${intentOf(e, p).words}`);
    const cover = rec.incoming === 0 ? "No damage is coming this turn." : p.block >= rec.incoming ? `Your ${p.block} block covers it.` : `You have ${p.block} block, so ${rec.incoming - p.block} would get through.`;
    $("c-situation").textContent = `${threats.join("; ")}. ${cover} You have ${p.energy} energy and ${p.hand.length} cards.`;
  }

  $("c-agent").textContent = rec.done ? "" : explain(rec, hl);

  const vals = rec.values;
  const maxAbs = vals ? Math.max(1e-9, ...vals.map((v) => Math.abs(v))) : 1;
  $("action-list").innerHTML = rec.legal
    .map((label, i) => {
      const v = vals ? vals[i] : null;
      const valHtml = v === null ? "<span></span><span></span>" : `<span class="val ${v < 0 ? "neg" : ""}"><i style="--w:${(100 * Math.abs(v)) / maxAbs}%"></i></span><span class="num">${v.toFixed(2)}</span>`;
      return `<li class="${i === hl ? "pick" : ""}" data-i="${i}"><span>${esc(describeAction(rec, i))}</span>${valHtml}</li>`;
    })
    .join("");

  // Log: every change up to the current record, newest at the bottom, current turn emphasized.
  const seq = S.mode === "replay" ? S.frames.slice(0, S.pos + 1) : S.history;
  const items = [{ turn: `Fight 1: ${enemyName(seq[0].encounter)}` }, { turn: "Turn 1" }, `Drew ${seq[0].state.player.hand.map(cardName).join(", ")}.`];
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

async function loadReplays() {
  S.replays = await api("/api/replays");
  const sel = $("replay-agent");
  sel.innerHTML = S.replays.map((r) => `<option value="${esc(r.agent)}">${esc(r.agent)}</option>`).join("");
  if (!S.replays.length) {
    $("seed-list").innerHTML = `<div class="empty">No logs in runs/. Run scripts/run_eval.py --log to create one.</div>`;
    return;
  }
  S.replayAgent = S.replayAgent && S.replays.some((r) => r.agent === S.replayAgent) ? S.replayAgent : S.replays[0].agent;
  sel.value = S.replayAgent;
  renderSeeds();
  const first = S.replays.find((r) => r.agent === S.replayAgent).seeds[0];
  if (first && S.replaySeed === null) await loadReplay(first.seed);
}

function renderSeeds() {
  const r = S.replays.find((x) => x.agent === S.replayAgent);
  $("seed-list").innerHTML = r.seeds
    .map((s) => {
      const mark = s.cleared === undefined ? "" : s.cleared ? `<span class="ok">won, ${s.final_hp} HP</span>` : `<span class="ko">lost</span>`;
      return `<div class="${s.seed === S.replaySeed ? "active" : ""}" data-seed="${s.seed}"><span>${s.seed}</span>${mark}</div>`;
    })
    .join("");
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

async function newRun() {
  const seed = parseInt($("play-seed").value || "0", 10);
  const agent = $("play-agent").value;
  const { session, record } = await api("/api/live/new", { seed, agent });
  S.session = session;
  S.history = [record];
  S.target = 0;
  render();
}

async function playAction(i) {
  const rec = current();
  if (!S.session || !rec || rec.done) return;
  rec.taken = i;
  const { record } = await api("/api/live/step", { session: S.session, action: i });
  S.history.push(record);
  if (!record.state.enemies[S.target] || record.state.enemies[S.target].hp <= 0) S.target = 0;
  render();
}

async function agentFinishesFight() {
  const fight = current() && current().fight;
  while (current() && !current().done && current().fight === fight) {
    await playAction(current().suggestion);
  }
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
    S.replaySeed = null;
    renderSeeds();
    const first = S.replays.find((r) => r.agent === S.replayAgent).seeds[0];
    if (first) await loadReplay(first.seed);
  });
  $("seed-list").addEventListener("click", (e) => {
    const row = e.target.closest("[data-seed]");
    if (row) loadReplay(parseInt(row.dataset.seed, 10));
  });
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
