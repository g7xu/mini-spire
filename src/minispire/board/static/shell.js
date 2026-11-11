// The Mini-Spire page: three modes behind tabs, each with its own boards so switching away and
// back keeps your place.
//
//   Watch an agent: one agent's run, stepped a card or a turn at a time, or on Auto.
//   Play:           your own run, compared turn by turn with what an agent would have done.
//   Versus:         you or an agent against an agent on the same seed, side by side.
//
// Every board is the normal board page in embed mode (/board?embed=1, see app.js) inside an
// iframe. The page drives it with postMessage commands and it reports its full record history
// after every move; the summary and the turn tables are computed from those records alone.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const before = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

let META = null;
const FRAMES = new Map(); // side id -> Side, to route messages from the frames

// ---------- one board ----------

class Side {
  constructor(match, id, host) {
    Object.assign(this, { match, id, control: "agent", agent: "greedy", h: [], pending: false, ready: null, error: null });
    this.wrap = document.createElement("div");
    this.wrap.className = "side";
    this.wrap.innerHTML = `<div class="side-label"><b></b><span></span><button class="retry" hidden>Retry</button></div>`;
    this.wrap.querySelector(".retry").addEventListener("click", () => match.retry(this));
    this.frame = document.createElement("iframe");
    this.frame.title = "Board";
    this.wrap.appendChild(this.frame);
    host.appendChild(this.wrap);
    FRAMES.set(id, this);
  }
  get last() {
    return this.h[this.h.length - 1];
  }
  get done() {
    return !!(this.last && this.last.done);
  }
  // Where the run is: [fight, turn]; a finished run is past every turn.
  get key() {
    const r = this.last;
    return !r ? [-1, 0] : r.done ? [99, 0] : [r.fight, r.turn];
  }
  get label() {
    return this.control === "human" ? "You" : this.agent;
  }
  send(msg) {
    this.frame.contentWindow.postMessage(msg, location.origin);
  }
  load() {
    this.h = [];
    this.pending = false;
    this.error = null;
    return new Promise((resolve) => {
      this.ready = resolve;
      this.frame.src = `/board?embed=1&side=${this.id}&control=${this.control}&t=${Date.now()}`;
    });
  }
  // Ask the board to move; it answers with its records, which clears `pending`.
  ask(cmd) {
    if (this.pending || (this.done && cmd !== "back")) return;
    this.pending = true;
    this.send({ cmd });
    this.match.draw();
  }
}

window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || !e.data || !e.data.evt) return;
  const side = FRAMES.get(e.data.side);
  if (!side || e.source !== side.frame.contentWindow) return;
  if (e.data.evt === "ready" && side.ready) {
    side.ready();
    side.ready = null;
  } else if (e.data.evt === "records") {
    side.h = e.data.records;
    side.pending = false;
    side.error = e.data.error || null;
    if (side.error) side.match.setAuto(false);
    side.match.draw();
    side.match.sync();
  }
});

// ---------- one mode: its boards, how they advance, and the comparison ----------

class Match {
  constructor(mode, ids) {
    this.mode = mode;
    this.root = document.querySelector(`[data-mode="${mode}"]`);
    const host = this.q(".boards");
    this.sides = ids.map((id) => new Side(this, id, host));
    this.auto = false;
    this.started = false;
    this.gap = 400; // ms between turns on Auto
  }
  q(sel) {
    return this.root.querySelector(sel);
  }

  async start(seed, setup, advise = false) {
    this.args = [seed, setup, advise];
    this.started = false;
    this.setAuto(false);
    setup.forEach((c, i) => Object.assign(this.sides[i], c));
    this.draw();
    await Promise.all(this.sides.map((s) => s.load()));
    this.started = true;
    for (const s of this.sides) {
      s.send({ cmd: "rate", rate: this.rate || 1.5 });
      s.send({ cmd: "new", seed, agent: s.agent, advise: s.control === "human" && advise });
    }
  }

  // With a human in the match, every agent board plays each turn once the human has ended it,
  // and waits at the next fight if it gets there first. Without one, Auto keeps stepping.
  // A board whose last request failed is left alone until retry().
  sync() {
    if (!this.started || this.sides.some((s) => !s.last)) return;
    const human = this.sides.find((s) => s.control === "human");
    if (human) {
      for (const s of this.sides) if (s !== human && !s.error && before(s.key, human.key)) s.ask("turn");
      return;
    }
    if (this.auto && this.sides.every((s) => !s.pending)) {
      if (this.sides.every((s) => s.done)) return this.setAuto(false);
      setTimeout(() => this.auto && this.nextTurn(), this.gap);
    }
  }
  // The boards that are furthest behind play one turn; level boards play together.
  nextTurn() {
    if (this.sides.some((s) => s.pending)) return;
    const live = this.sides.filter((s) => !s.done);
    if (!live.length) return;
    const min = live.map((s) => s.key).reduce((a, b) => (before(b, a) ? b : a));
    for (const s of live) if (!before(min, s.key)) s.ask("turn");
  }
  // Pick up after a failed request: a board that never loaded its run starts over, an agent
  // board plays the turn it owes, and a human's board just takes input again.
  retry(side) {
    if (!side.last) return this.start(...this.args);
    side.error = null;
    this.draw();
    if (this.sides.some((s) => s.control === "human")) this.sync();
    else if (side.control === "agent") this.nextTurn();
  }
  setAuto(on) {
    this.auto = on;
    const b = this.q(".auto");
    if (b) {
      b.classList.toggle("on", on);
      b.textContent = on ? "Pause ❚❚" : "Auto ▶";
    }
    if (on) this.sync();
  }

  draw() {
    if (!META) return;
    for (const s of this.sides) {
      s.wrap.querySelector("b").textContent = s.label;
      s.wrap.querySelector(".side-label span").textContent = status(s);
      s.wrap.querySelector(".retry").hidden = !s.error;
      s.wrap.classList.toggle("failed", !!s.error);
      s.wrap.classList.toggle("acting", s.pending);
    }
    const ready = this.sides.every((s) => s.last);
    const agree = this.q(".agreement");
    if (!ready) {
      this.q(".summary").innerHTML = "";
      this.q(".fights").innerHTML = "";
      if (agree) agree.hidden = true;
      return;
    }
    const rows = this.sides.map(turnRows);
    if (agree) {
      const human = this.sides.find((s) => s.control === "human");
      const picks = human ? human.h.filter((r) => isNum(r.taken) && isNum(r.suggestion)) : [];
      const same = picks.filter((r) => r.legal[r.taken] === r.legal[r.suggestion]).length;
      agree.hidden = !picks.length;
      if (picks.length)
        agree.innerHTML = `Your picks matched ${esc(human.agent)}'s on <b>${same} of ${picks.length}</b> decisions (${Math.round((100 * same) / picks.length)}%). Underlined cards are where ${esc(human.agent)} would have done something else in your exact position; hover one to see what.`;
    }
    this.q(".summary").innerHTML = summaryHtml(this.sides, rows);
    this.q(".fights").innerHTML = fightsHtml(this.sides, rows);
  }
}

const isNum = (v) => v !== null && v !== undefined;

function status(side) {
  const r = side.last;
  if (side.error) return `request failed: ${side.error}`;
  if (!r) return "loading…";
  const p = r.state.player;
  if (r.done) return r.won ? `cleared with ${Math.max(p.hp, 0)} HP` : `died in fight ${r.fight + 1}`;
  return `HP ${p.hp}/${p.max_hp} · fight ${r.fight + 1}/${META.fights} · turn ${r.turn}${side.pending ? " · playing…" : ""}`;
}

// ---------- what each turn did ----------

const enemyName = (kind) => META.enemies[kind].name;
const cardName = (cid) => META.cards[cid].name;
const describe = (rec, i) => {
  const a = rec.actions[i];
  if (a.end) return "End turn";
  const name = cardName(rec.state.player.hand[a.hand_index]);
  return a.target === null ? name : `${name} on ${enemyName(rec.state.enemies[a.target].kind)}`;
};

// One row per (fight, turn): the cards played, damage dealt to enemy HP, block gained, HP lost
// (including the enemies' turn that follows), and where a human's pick differs from the agent's.
function turnRows(side) {
  const rows = new Map();
  const h = side.h;
  for (let k = 0; k < h.length; k++) {
    const r = h[k];
    const id = `${r.fight}|${r.turn}`;
    if (!rows.has(id)) rows.set(id, { fight: r.fight, turn: r.turn, plays: [], dealt: 0, block: 0, hpStart: r.state.player.hp, hpEnd: r.state.player.hp, over: false });
    const row = rows.get(id);
    const next = h[k + 1];
    const ai = r.taken;
    if (!next || !isNum(ai)) continue;
    const a = r.actions[ai];
    const differs = side.control === "human" && isNum(r.suggestion) && r.legal[ai] !== r.legal[r.suggestion];
    const would = differs ? `${side.agent} would play ${describe(r, r.suggestion)}` : "";
    if (a.end) {
      if (differs) row.plays.push({ name: "End turn", type: "end", differs, would });
      row.hpEnd = next.state.player.hp;
      row.over = true;
      continue;
    }
    const cid = r.state.player.hand[a.hand_index];
    const multi = r.state.enemies.filter((e) => e.hp > 0).length > 1;
    const target = a.target !== null && multi ? ` → ${enemyName(r.state.enemies[a.target].kind)}` : "";
    row.plays.push({ name: cardName(cid) + target, type: META.cards[cid].type, differs, would });
    if (next.fight === r.fight) {
      r.state.enemies.forEach((pe, i) => {
        const ce = next.state.enemies[i];
        if (pe.hp > 0 && ce) row.dealt += Math.max(0, pe.hp - Math.max(ce.hp, 0));
      });
      row.block += Math.max(0, next.state.player.block - r.state.player.block);
      if (next.done) row.over = true;
    } else {
      // The record after a fight's last kill is the next fight; the kill took the target's HP.
      if (a.target !== null) row.dealt += Math.max(0, r.state.enemies[a.target].hp);
      row.over = true;
    }
  }
  return [...rows.values()];
}

const lostIn = (r) => Math.max(0, r.hpStart - Math.max(r.hpEnd, 0));
function fightTotals(rows, f) {
  const rs = rows.filter((r) => r.fight === f);
  return {
    turns: rs.length,
    dealt: rs.reduce((t, r) => t + r.dealt, 0),
    block: rs.reduce((t, r) => t + r.block, 0),
    lost: rs.reduce((t, r) => t + lostIn(r), 0),
  };
}

// Per side, the class of each value: "better" on the best one when two sides compare.
function marks(values, higher) {
  if (values.length < 2 || values.some((v) => v === null) || values[0] === values[1]) return values.map(() => "");
  const best = higher ? Math.max(...values) : Math.min(...values);
  return values.map((v) => (v === best ? "better" : ""));
}

function summaryHtml(sides, rows) {
  const fights = Math.max(...sides.map((s) => s.last.fight)) + 1;
  const sums = sides.map((s, i) => {
    const r = s.last;
    // A fight this side never reached has no numbers (null), not zeros.
    const per = [...Array(fights).keys()].map((f) => (f <= r.fight ? fightTotals(rows[i], f) : null));
    const reached = per.filter(Boolean);
    return {
      side: s,
      cleared: r.done ? (r.won ? 1 : 0) : null,
      hp: Math.max(r.state.player.hp, 0),
      fightsWon: r.results.length - (r.done && !r.won ? 1 : 0),
      dealt: reached.reduce((t, x) => t + x.dealt, 0),
      block: reached.reduce((t, x) => t + x.block, 0),
      lost: per.map((x) => (x ? x.lost : null)),
      turns: per.map((x) => (x ? x.turns : null)),
      over: (f) => r.fight > f || r.done,
    };
  });
  let verdict = "";
  if (sums.length === 2 && sides.every((s) => s.done)) {
    // The proposal's order: a clear beats a loss, then final HP, then fewer turns.
    const order = (x) => [x.cleared, x.hp, -x.turns.reduce((t, n) => t + (n || 0), 0)];
    const [oa, ob] = sums.map(order);
    const k = oa.findIndex((v, i) => v !== ob[i]);
    if (k < 0) verdict = "A draw.";
    else {
      const w = oa[k] > ob[k] ? sides[0] : sides[1];
      verdict = `${esc(w.label)} ${w.label === "You" ? "win" : "wins"}${[": a clear beats a loss.", " on final HP.", " on fewer turns."][k]}`;
    }
  }
  const row = (label, get, higher, fmt = String, compare = true) => {
    const vals = sums.map(get);
    const cls = compare ? marks(vals, higher) : vals.map(() => "");
    return `<tr><td>${label}</td>${vals.map((v, i) => `<td class="num ${cls[i]}">${v !== null ? fmt(v) : sums[i].side.done ? "—" : "…"}</td>`).join("")}</tr>`;
  };
  const perFight = [...Array(fights).keys()]
    .map(
      (f) =>
        row(`Fight ${f + 1}: HP lost`, (x) => x.lost[f], false) +
        row(`Fight ${f + 1}: turns`, (x) => x.turns[f], false, String, sums.every((x) => x.over(f)))
    )
    .join("");
  return (
    (verdict ? `<p class="winner">${verdict}</p>` : "") +
    `<table class="sum"><thead><tr><th></th>${sides.map((s) => `<th class="num">${esc(s.label)}</th>`).join("")}</tr></thead><tbody>` +
    row("Cleared the run", (x) => x.cleared, true, (v) => (v ? "yes" : "no")) +
    row(sides.every((s) => s.done) ? "Final HP" : "HP now", (x) => x.hp, true) +
    row("Fights won", (x) => x.fightsWon, true) +
    perFight +
    row("Damage dealt", (x) => x.dealt, true) +
    row("Block gained", (x) => x.block, true) +
    `</tbody></table>`
  );
}

function chips(plays) {
  if (!plays.length) return `<span class="muted">—</span>`;
  return `<div class="chips">${plays.map((p) => `<span class="chip ${p.type} ${p.differs ? "differs" : ""}" ${p.would ? `title="${esc(p.would)}"` : ""}>${esc(p.name)}</span>`).join("")}</div>`;
}

// Turn by turn, one table per fight, newest fight first.
function fightsHtml(sides, rows) {
  const fights = Math.max(...sides.map((s) => s.last.fight)) + 1;
  const out = [];
  for (let f = fights - 1; f >= 0; f--) {
    const per = rows.map((rs) => rs.filter((r) => r.fight === f));
    const n = Math.max(...per.map((rs) => rs.length));
    const owner = sides.find((s) => s.h.some((r) => r.fight === f));
    const encounter = owner.h.find((r) => r.fight === f).encounter;
    const body = [];
    for (let t = 0; t < n; t++) {
      const rs = per.map((x) => x[t]);
      const comparable = rs.length === 2 && rs.every((r) => r && r.over);
      const dm = comparable ? marks(rs.map((r) => r.dealt), true) : rs.map(() => "");
      const lm = comparable ? marks(rs.map(lostIn), false) : rs.map(() => "");
      const cells = rs
        .map((r, i) =>
          r
            ? `<td class="split">${chips(r.plays)}</td><td class="num ${dm[i]}">${r.dealt}</td><td class="num">${r.block}</td><td class="num ${lm[i]}">${r.over ? lostIn(r) : "…"}</td>`
            : `<td class="split muted" colspan="4">fight over</td>`
        )
        .join("");
      body.push(`<tr><td class="num">${t + 1}</td>${cells}</tr>`);
    }
    const foot = per.map((_, i) => fightTotals(rows[i], f)).map((x) => `<td class="split">${x.turns} turns</td><td class="num">${x.dealt}</td><td class="num">${x.block}</td><td class="num">${x.lost}</td>`).join("");
    const cols = `<col class="c-turn">${sides.map(() => `<col class="c-play"><col class="c-num"><col class="c-num"><col class="c-num">`).join("")}`;
    const head = sides.map((s) => `<th class="split">${esc(s.label)} played</th><th class="num">Dmg</th><th class="num">Block</th><th class="num">HP lost</th>`).join("");
    out.push(
      `<div class="fight"><h3>Fight ${f + 1}: ${esc(META.encounters[encounter].name)}</h3>` +
        `<div class="scroll"><table><colgroup>${cols}</colgroup><thead><tr><th class="num">Turn</th>${head}</tr></thead>` +
        `<tbody>${body.join("")}</tbody><tfoot><tr><td></td>${foot}</tr></tfoot></table></div></div>`
    );
  }
  return out.join("");
}

// ---------- the three modes ----------

const options = (agents, selected = "greedy") => agents.map((a) => `<option value="${esc(a)}" ${a === selected ? "selected" : ""}>${esc(a)}</option>`).join("");
const seedOf = (m) => Math.max(0, parseInt(m.q(".seed").value || "0", 10) || 0);
// "Random seed": write a fresh seed into the seed box, so it can be read off or replayed, then start.
const RANDOM_SEEDS = 1_000_000;
const onRandom = (m, go) =>
  m.q(".random").addEventListener("click", () => {
    m.q(".seed").value = String(Math.floor(Math.random() * RANDOM_SEEDS));
    go();
  });

const MODES = {
  watch: {
    ids: ["watch"],
    init(m) {
      m.q(".agent").innerHTML = options(META.agents);
      const go = () => m.start(seedOf(m), [{ control: "agent", agent: m.q(".agent").value }]);
      m.go = go;
      m.q(".go").addEventListener("click", go);
      onRandom(m, () => (go(), markSeed(m)));
      m.q(".agent").addEventListener("change", () => (loadSeeds(m), go()));
      m.q(".restart").addEventListener("click", go);
      m.q(".back").addEventListener("click", () => (m.setAuto(false), m.sides[0].ask("back")));
      m.q(".step").addEventListener("click", () => (m.setAuto(false), m.sides[0].ask("step")));
      m.q(".turn").addEventListener("click", () => (m.setAuto(false), m.nextTurn()));
      m.q(".auto").addEventListener("click", () => m.setAuto(!m.auto));
      m.q(".rate").addEventListener("input", (e) => {
        m.rate = parseFloat(e.target.value);
        m.gap = 600 / m.rate;
        m.q(".rate-val").textContent = `${m.rate}×`;
        m.sides[0].send({ cmd: "rate", rate: m.rate });
      });
      m.rate = 1.5;
      m.q(".seeds").addEventListener("click", (e) => {
        if (e.target.closest("[data-more]")) return loadSeeds(m, true);
        const row = e.target.closest("[data-seed]");
        if (!row) return;
        m.q(".seed").value = row.dataset.seed;
        go();
        markSeed(m);
      });
      loadSeeds(m);
      go();
    },
  },
  play: {
    ids: ["play"],
    init(m) {
      m.q(".agent").innerHTML = options(META.agents);
      // Your game asks this agent for its pick at every decision, for the comparison.
      const go = () => m.start(seedOf(m), [{ control: "human", agent: m.q(".agent").value }], m.q(".advise").checked);
      m.q(".go").addEventListener("click", go);
      onRandom(m, go);
      m.q(".agent").addEventListener("change", go);
      m.q(".advise").addEventListener("change", (e) => m.started && m.sides[0].send({ cmd: "advise", on: e.target.checked }));
      go();
    },
  },
  versus: {
    ids: ["vs-left", "vs-right"],
    init(m) {
      m.q(".left").innerHTML = `<option value="you" selected>You</option>` + options(META.agents, null);
      m.q(".agent").innerHTML = options(META.agents);
      const go = () => {
        const right = m.q(".agent").value;
        const left = m.q(".left").value;
        const human = left === "you";
        m.q(".human-only").hidden = !human;
        m.q(".agents-only").hidden = human;
        // Your board asks the right agent for its pick at every decision, for the comparison.
        m.start(seedOf(m), [{ control: human ? "human" : "agent", agent: human ? right : left }, { control: "agent", agent: right }], human && m.q(".advise").checked);
      };
      m.q(".go").addEventListener("click", go);
      onRandom(m, go);
      m.q(".advise").addEventListener("change", (e) => m.started && m.sides[0].control === "human" && m.sides[0].send({ cmd: "advise", on: e.target.checked }));
      m.q(".turn").addEventListener("click", () => (m.setAuto(false), m.nextTurn()));
      m.q(".auto").addEventListener("click", () => m.setAuto(!m.auto));
      go();
    },
  },
};

// The evaluation seeds with each one's result for the watched agent, a page at a time.
const EVAL_SEED_START = 100000;
async function loadSeeds(m, more = false) {
  const agent = m.q(".agent").value;
  const have = more ? m.seedList || [] : [];
  const res = await fetch(`/api/replays?agent=${encodeURIComponent(agent)}&start=${EVAL_SEED_START + have.length}&count=50`);
  if (!res.ok) return;
  m.seedList = have.concat(await res.json());
  m.q(".seeds").innerHTML =
    `<h3>Evaluation seeds · ${esc(agent)}</h3><div class="list">` +
    m.seedList.map((s) => `<div data-seed="${s.seed}"><span>${s.seed}</span>${s.cleared ? `<span class="ok">won, ${s.final_hp} HP</span>` : `<span class="ko">lost</span>`}</div>`).join("") +
    `<div class="more" data-more="1">Show 50 more</div></div>`;
  markSeed(m);
}
function markSeed(m) {
  const seed = m.q(".seed").value;
  m.q(".seeds").querySelectorAll("[data-seed]").forEach((d) => d.classList.toggle("active", d.dataset.seed === seed));
}

const matches = {};
let shown = null;
function show(mode) {
  if (!MODES[mode]) mode = "watch";
  shown = mode;
  for (const [name, m] of Object.entries(matches)) if (name !== mode) m.setAuto(false);
  document.querySelectorAll(".mode").forEach((s) => (s.hidden = s.dataset.mode !== mode));
  document.querySelectorAll("[data-tab]").forEach((a) => a.classList.toggle("active", a.dataset.tab === mode));
  if (!matches[mode]) {
    matches[mode] = new Match(mode, MODES[mode].ids);
    MODES[mode].init(matches[mode]);
  }
}

// Board keys pressed outside the board's frame go to your board, so you need not click into it
// first. Keys typed into a field, or Enter and Space on a focused button, stay on the page.
const BOARD_KEY = /^([0-9]|[aesxAESX]|Enter|Escape)$/;
document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (!BOARD_KEY.test(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (t.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName)) return;
  if (e.key === "Enter" && ["BUTTON", "A", "SUMMARY"].includes(t.tagName)) return;
  const m = matches[shown];
  const you = m && m.started && m.sides.find((s) => s.control === "human");
  if (!you) return;
  e.preventDefault();
  you.send({ cmd: "key", key: e.key });
});

async function main() {
  const res = await fetch("/api/meta");
  if (res.status === 401) {
    location.href = "/login";
    return;
  }
  META = await res.json();
  $("sign-out").hidden = !META.auth;
  window.addEventListener("hashchange", () => show(location.hash.slice(1)));
  show(location.hash.slice(1) || (location.pathname === "/versus" ? "versus" : "watch"));
}

main();
