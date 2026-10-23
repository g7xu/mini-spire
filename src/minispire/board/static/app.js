// The page is a function of one decision record (see docs/design.md, "Board").
// Replay mode walks a list of records from the log; play mode asks the server for the next one.

const $ = (id) => document.getElementById(id);
const api = async (path, body) => {
  const res = await fetch(path, body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || res.statusText);
  return json;
};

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
  record: null,
  advise: true,
  target: 0,
};

// ---------- helpers ----------

const cardText = (c) => {
  const parts = [];
  if (c.damage) parts.push(`Deal ${c.damage} damage.`);
  if (c.block) parts.push(`Gain ${c.block} Block.`);
  if (c.vulnerable) parts.push(`Apply ${c.vulnerable} Vulnerable.`);
  return parts.join(" ");
};

const intentText = (enemy, player) => {
  const spec = S.meta.enemies[enemy.kind];
  const m = spec.moves[enemy.intent];
  const parts = [];
  if (m.damage) {
    let per = m.damage + enemy.strength;
    if (player.vulnerable > 0) per = Math.floor(per * 1.5);
    parts.push(`attack ${per}${m.hits > 1 ? `×${m.hits}` : ""}`);
  }
  if (m.block) parts.push(`block ${m.block}`);
  if (m.strength) parts.push(`+${m.strength} Str`);
  if (m.vulnerable) parts.push(`${m.vulnerable} Vulnerable`);
  if (m.shrink) parts.push("Shrink");
  return `<b>${m.name}</b> · ${parts.join(" · ")}`;
};

const bar = (hp, max) =>
  `<div class="bar"><i style="--w:${Math.max(0, (100 * hp) / max)}%"></i><span>${Math.max(hp, 0)} / ${max}</span></div>`;

const chips = (c) => {
  const out = [];
  if (c.block) out.push(`<span class="chip block">Block ${c.block}</span>`);
  if (c.strength) out.push(`<span class="chip str">Str ${c.strength}</span>`);
  if (c.vulnerable) out.push(`<span class="chip vuln">Vuln ${c.vulnerable}</span>`);
  if (c.shrink_from !== undefined && c.shrink_from !== null) out.push(`<span class="chip shrink">Shrunk</span>`);
  return out.length ? `<div class="chips">${out.join("")}</div>` : "";
};

// Which legal index does clicking this hand card correspond to, given the selected target?
const actionForCard = (rec, handIndex) => {
  const same = rec.actions.map((a, i) => [a, i]).filter(([a]) => a.hand_index === handIndex);
  if (!same.length) return -1;
  const hit = same.find(([a]) => a.target === null || a.target === S.target);
  return (hit || same[0])[1];
};

const highlightIndex = (rec) => {
  if (S.mode === "replay") return rec.chosen;
  return S.advise ? rec.suggestion : null;
};

// ---------- render ----------

function render(rec) {
  if (!rec) return;
  const st = rec.state;
  const p = st.player;
  const hl = highlightIndex(rec);
  const hlAction = hl !== null && hl !== undefined ? rec.actions[hl] : null;
  const live = S.mode === "play" && !rec.done;

  const encName = S.meta.enemies[rec.encounter].name;
  $("fight-header").innerHTML =
    `Fight <b>${rec.fight + 1}/${S.meta.fights}</b> · <b>${encName}</b> · turn <b>${rec.turn}</b>` +
    (S.mode === "replay" ? ` · <span>${rec.agent} · seed ${rec.seed}</span>` : ` · <span>seed ${rec.seed}</span>`);

  $("enemies").innerHTML = st.enemies
    .map((e, i) => {
      const spec = S.meta.enemies[e.kind];
      const cls = ["enemy", e.hp > 0 ? "" : "dead", i === S.target ? "selected" : ""].join(" ");
      const intent = e.hp > 0 ? intentText(e, p) : "dead";
      return `<div class="${cls}" data-i="${i}"><div class="name">${spec.name}</div>${bar(e.hp, e.max_hp)}${chips(e)}<div class="intent">${intent}</div></div>`;
    })
    .join("");

  const pips = Array.from({ length: S.meta.player.energy }, (_, i) => `<i class="${i < p.energy ? "on" : ""}"></i>`).join("");
  $("player").innerHTML =
    `<div><div class="name">Ironclad</div>${bar(p.hp, p.max_hp)}${chips(p)}</div>` +
    `<div><div class="energy">${pips}</div><div class="piles">draw ${p.draw.length} · discard ${p.discard.length}</div></div>`;

  $("hand").innerHTML = p.hand
    .map((cid, i) => {
      const c = S.meta.cards[cid];
      const ai = actionForCard(rec, i);
      const playable = live && ai >= 0;
      const pick = hlAction && hlAction.hand_index === i;
      const cls = ["card", playable ? "playable" : live ? "unplayable" : "", pick ? "pick" : ""].join(" ");
      return `<div class="${cls}" data-i="${i}"><span class="cost">${c.cost}</span><div class="title">${c.name}</div><div class="text">${cardText(c)}</div><div class="kind">${c.type}</div></div>`;
    })
    .join("");

  const endBtn = $("end-turn");
  endBtn.disabled = !live;
  endBtn.classList.toggle("pick", !!(hlAction && hlAction.end));

  const incoming = rec.done ? "" : `incoming ${rec.incoming} · block ${p.block}`;
  $("incoming").textContent = incoming;
  const vals = rec.values;
  const maxAbs = vals ? Math.max(1e-9, ...vals.map((v) => Math.abs(v))) : 1;
  $("action-list").innerHTML = rec.legal
    .map((label, i) => {
      const v = vals ? vals[i] : null;
      const valHtml =
        v === null
          ? "<span></span><span></span>"
          : `<span class="val ${v < 0 ? "neg" : ""}"><i style="--w:${(100 * Math.abs(v)) / maxAbs}%"></i></span><span class="num">${v.toFixed(2)}</span>`;
      return `<li class="${i === hl ? "pick" : ""}" data-i="${i}"><span class="n">${i}</span><span>${label}</span>${valHtml}</li>`;
    })
    .join("");

  const banner = $("banner");
  if (rec.done) {
    const lines = rec.results.map((r) => `${S.meta.enemies[r.encounter].name}: lost ${r.hp_lost} HP in ${r.turns} turns`);
    banner.className = `banner ${rec.won ? "won" : "lost"}`;
    banner.innerHTML = `<div>${rec.won ? "RUN WON" : "RUN LOST"} · final HP ${Math.max(p.hp, 0)}<small>${lines.join("\n")}</small></div>`;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }

  $("pos").textContent = S.mode === "replay" && S.frames.length ? `${S.pos + 1} / ${S.frames.length}` : "– / –";
  $("toggle").textContent = S.playing ? "⏸" : "▶";
}

// ---------- replay ----------

async function loadReplays() {
  S.replays = await api("/api/replays");
  const sel = $("replay-agent");
  sel.innerHTML = S.replays.map((r) => `<option value="${r.agent}">${r.agent}</option>`).join("");
  if (!S.replays.length) {
    $("seed-list").innerHTML = `<div class="empty">no logs in runs/ — run scripts/run_eval.py --log</div>`;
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
      const mark = s.cleared === undefined ? "" : s.cleared ? `<span class="ok">✓ ${s.final_hp}</span>` : `<span class="ko">✗</span>`;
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
  render(S.frames[0]);
}

function seek(pos) {
  if (!S.frames.length) return;
  S.pos = Math.max(0, Math.min(S.frames.length - 1, pos));
  render(S.frames[S.pos]);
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
  S.record = record;
  S.target = 0;
  render(record);
}

async function playAction(i) {
  if (!S.session || !S.record || S.record.done) return;
  const { record } = await api("/api/live/step", { session: S.session, action: i });
  S.record = record;
  if (!record.state.enemies[S.target] || record.state.enemies[S.target].hp <= 0) S.target = 0;
  render(record);
}

async function agentFinishesFight() {
  const fight = S.record && S.record.fight;
  while (S.record && !S.record.done && S.record.fight === fight) {
    await playAction(S.record.suggestion);
  }
}

// ---------- wiring ----------

function setMode(mode) {
  stop();
  S.mode = mode;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === mode));
  $("mode-replay").hidden = mode !== "replay";
  $("mode-play").hidden = mode !== "play";
  if (mode === "replay") render(S.frames[S.pos]);
  else if (S.record) render(S.record);
  else newRun();
}

async function main() {
  S.meta = await api("/api/meta");
  $("play-agent").innerHTML = S.meta.agents.map((a) => `<option value="${a}" ${a === "greedy" ? "selected" : ""}>${a}</option>`).join("");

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
    $("speed-val").textContent = `${S.speed}×`;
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
    if (S.mode === "play" && S.record) render(S.record);
  });
  $("agent-step").addEventListener("click", () => S.record && playAction(S.record.suggestion));
  $("agent-fight").addEventListener("click", agentFinishesFight);
  $("hand").addEventListener("click", (e) => {
    const card = e.target.closest(".card.playable");
    if (!card || S.mode !== "play") return;
    const ai = actionForCard(S.record, parseInt(card.dataset.i, 10));
    if (ai >= 0) playAction(ai);
  });
  $("end-turn").addEventListener("click", () => {
    if (S.mode !== "play" || !S.record) return;
    const ai = S.record.actions.findIndex((a) => a.end);
    if (ai >= 0) playAction(ai);
  });
  $("enemies").addEventListener("click", (e) => {
    const tile = e.target.closest(".enemy");
    if (!tile) return;
    S.target = parseInt(tile.dataset.i, 10);
    render(S.mode === "replay" ? S.frames[S.pos] : S.record);
  });
  $("action-list").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    if (S.mode === "play") playAction(parseInt(li.dataset.i, 10));
  });

  await loadReplays();
}

main().catch((err) => {
  $("fight-header").textContent = `error: ${err.message}`;
});
