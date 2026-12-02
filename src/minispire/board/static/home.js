// The landing page: the forest scene with the knight facing a few enemies, the project video, one
// board on which an agent plays run after run, and the team. All art comes from art.js.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// `i` staggers the figure's entrance and puts its idle motion out of step with its neighbours'.
const sprite = (kind, i = 0) =>
  `<figure class="${ART.FLOATS.has(kind) ? "floats" : ""}" style="--h:${ART.HEIGHT[kind]};--i:${i}">${ART.SPRITES[kind]}</figure>`;

$("scene").innerHTML = ART.SCENE;
$("scene").querySelector("svg").setAttribute("preserveAspectRatio", "xMidYMid slice");
$("cast").innerHTML =
  `<div class="hero-side">${sprite("ironclad")}</div>` +
  `<div class="foe-side">${["nibbit", "shrinker_beetle", "flyconid", "mawler"].map((k, i) => sprite(k, i + 1)).join("")}</div>`;

// ---------- the live board ----------

const AGENT = "turn_dfs";
const EVAL_SEED_START = 100000;
const TURN_GAP = 700; // ms between the agent's turns
const NEXT_RUN_GAP = 5000; // ms a finished run stays on screen
const frame = $("live");
const send = (msg) => frame.contentWindow.postMessage(msg, location.origin);
let seed = 0;

function newRun() {
  seed = EVAL_SEED_START + Math.floor(Math.random() * 1000);
  send({ cmd: "rate", rate: 1.5 });
  send({ cmd: "new", seed, agent: AGENT });
}

function describe(r) {
  const hp = Math.max(r.state.player.hp, 0);
  if (r.done) return r.won ? `Seed ${seed}: cleared all three fights with ${hp} HP left.` : `Seed ${seed}: fell in fight ${r.fight + 1}.`;
  return `Seed ${seed}, fight ${r.fight + 1} of 3, turn ${r.turn}, ${hp} HP.`;
}

window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return;
  if (e.data.evt === "ready") return newRun();
  if (e.data.evt !== "records") return;
  if (e.data.error) {
    $("live-status").textContent = "The board lost its connection. Reload the page to start it again.";
    return;
  }
  const r = e.data.records[e.data.records.length - 1];
  if (!r) return;
  $("live-status").textContent = describe(r);
  if (r.done) setTimeout(newRun, NEXT_RUN_GAP);
  else setTimeout(() => send({ cmd: "turn" }), TURN_GAP);
});
frame.src = "/board?embed=1&side=live&control=agent";

// ---------- the project video ----------

const video = $("video");
if (video.dataset.src) {
  // The server's Referrer-Policy hides this page from other sites, and YouTube refuses to play an
  // embed that does not say which site it is on, so the frame sends the origin itself.
  video.innerHTML = `<iframe src="${esc(video.dataset.src)}" title="Mini-Spire project video" allow="fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
}

// ---------- the team ----------

// Each of us stands in as one of the game's smaller monsters.
const PEOPLE = [
  { name: "Shou-Yi (Ray) Hung", kind: "nibbit" },
  { name: "Guoxuan (Jason) Xu", kind: "flyconid" },
  { name: "Yueer Zhou", kind: "leaf_slime_m" },
];
$("people").innerHTML = PEOPLE.map((p, i) => `<div class="person">${sprite(p.kind, i)}<span>${esc(p.name)}</span></div>`).join("");

// ---------- the agents and what their answers cost ----------

const COUNT_MS = 900;
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const perRun = (s) => `${s < 1 ? s.toFixed(2) : Math.round(s)} s a run`;

// `playable` holds the agent names the board offers, as /api/meta lists them.
function agentRow(a, playable) {
  const board = playable.has(a.id) ? ` · <a href="/play#versus">play against it</a>` : "";
  return (
    `<li class="${a.best ? "best" : ""}"><b class="rate" data-to="${a.clear}">${a.clear.toFixed(1)}</b>` +
    `<div><h3>${esc(a.name)}</h3><p>${esc(a.how)}</p><p class="fine">${perRun(a.seconds)}${board}</p></div></li>`
  );
}

// The rates count up, once, when they scroll into view.
function countUp(list) {
  const count = (el) => {
    const to = Number(el.dataset.to);
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / COUNT_MS);
      el.textContent = (to * (1 - (1 - t) ** 3)).toFixed(1);
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        seen.unobserve(e.target);
        count(e.target);
      }
    },
    { threshold: 0.6 }
  );
  list.querySelectorAll(".rate").forEach((el) => seen.observe(el));
}

// Clear rate against seconds per run, on a log time axis: the agents span four orders of
// magnitude. Sized in real pixels and redrawn on resize, so the labels stay readable on a phone.
const X_TICKS = [0.01, 0.1, 1, 10, 100];
const Y_TICKS = [0, 25, 50, 75, 100];
const X_MIN = 0.006;
const X_MAX = 100;

function drawChart(el, agents) {
  const W = el.clientWidth;
  if (!W) return;
  const H = W < 520 ? 320 : 400;
  const m = { l: 44, r: 22, t: 38, b: 46 };
  const x = (s) => m.l + ((Math.log10(s) - Math.log10(X_MIN)) / (Math.log10(X_MAX) - Math.log10(X_MIN))) * (W - m.l - m.r);
  const y = (c) => H - m.b - (c / 100) * (H - m.t - m.b);
  const grid =
    Y_TICKS.map((c) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(c)}" y2="${y(c)}"/><text class="tick" x="${m.l - 10}" y="${y(c)}" text-anchor="end" dominant-baseline="middle">${c}</text>`).join("") +
    X_TICKS.map((s) => `<text class="tick" x="${x(s)}" y="${H - m.b + 20}" text-anchor="middle">${s} s</text>`).join("");
  const dots = agents
    .map((a) => {
      // A label goes to the right of its dot unless that would run off the plot.
      const left = x(a.seconds) > W * 0.62;
      return (
        `<g class="dot ${a.best ? "best" : ""}" tabindex="0" data-tip="${esc(`${a.name}: clears ${a.clear.toFixed(1)}%, ${perRun(a.seconds)}`)}" data-x="${x(a.seconds)}" data-y="${y(a.clear)}">` +
        `<circle class="hit" cx="${x(a.seconds)}" cy="${y(a.clear)}" r="18"/>` +
        `<circle class="mark" cx="${x(a.seconds)}" cy="${y(a.clear)}" r="6"/>` +
        `<text x="${x(a.seconds) + (left ? -12 : 12)}" y="${y(a.clear)}" text-anchor="${left ? "end" : "start"}" dominant-baseline="middle">${esc(a.name)}</text></g>`
      );
    })
    .join("");
  el.innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">${grid}` +
    `<text class="axis" x="0" y="12">Runs cleared, %</text>` +
    `<text class="axis" x="${W - m.r}" y="${H - 6}" text-anchor="end">Time per run, log scale</text>${dots}</svg><div class="tip" hidden></div>`;
  const tip = el.querySelector(".tip");
  for (const g of el.querySelectorAll(".dot")) {
    const show = () => {
      tip.textContent = g.dataset.tip;
      tip.hidden = false;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.min(Math.max(Number(g.dataset.x), half), W - half)}px`;
      tip.style.top = `${Number(g.dataset.y) - 14}px`;
    };
    const hide = () => (tip.hidden = true);
    g.addEventListener("pointerenter", show);
    g.addEventListener("focus", show);
    g.addEventListener("pointerleave", hide);
    g.addEventListener("blur", hide);
  }
}

Promise.all(["/static/results.json", "/api/meta"].map((url) => fetch(url).then((r) => r.json())))
  .then(([{ note, agents }, meta]) => {
    const playable = new Set(meta.agents);
    $("results-note").textContent = note;
    $("agent-list").innerHTML = agents.map((a) => agentRow(a, playable)).join("");
    if (!still) countUp($("agent-list"));
    const chart = $("chart");
    drawChart(chart, agents);
    new ResizeObserver(() => drawChart(chart, agents)).observe(chart);
  });
