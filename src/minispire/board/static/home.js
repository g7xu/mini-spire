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

const AGENT = "greedy";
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
  video.innerHTML = `<iframe src="${esc(video.dataset.src)}" title="Mini-Spire project video" allow="fullscreen; picture-in-picture" allowfullscreen></iframe>`;
}

// ---------- the team ----------

// Each of us stands in as one of the game's smaller monsters.
const PEOPLE = [
  { name: "Shou-Yi (Ray) Hung", kind: "nibbit" },
  { name: "Guoxuan (Jason) Xu", kind: "flyconid" },
  { name: "Yueer Zhou", kind: "leaf_slime_m" },
];
$("people").innerHTML = PEOPLE.map((p, i) => `<div class="person">${sprite(p.kind, i)}<span>${esc(p.name)}</span></div>`).join("");

// ---------- the clear rates count up, once, when they scroll into view ----------

const COUNT_MS = 900;
const rates = [...document.querySelectorAll(".rate[data-to]")];
if (rates.length && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const count = (el) => {
    const to = Number(el.dataset.to);
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / COUNT_MS);
      el.textContent = Math.round(to * (1 - (1 - t) ** 3));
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
  rates.forEach((el) => seen.observe(el));
}
