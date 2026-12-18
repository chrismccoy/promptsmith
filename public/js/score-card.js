import { TIER_CLASS, formatScore, NO_SCORE_GLYPH } from "./constants.js";

const CARD_CLASS =
  "card {family} mt-[10px] px-[16px] pt-[18px] pb-[16px] text-center";
const IDLE_NOTE =
  "Your score lands here, about a minute after you send a prompt.";
export const DEMO_NOTE = "Every prompt lands on one of these four levels.";
const DEMO_INTERVAL_MS = 1900;

const DEMO_STEPS = [
  { level: "Novice", band: "1-3", score: 2 },
  { level: "Intermediate", band: "4-6", score: 5 },
  { level: "Advanced", band: "7-8", score: 7.5 },
  { level: "Expert", band: "9-10", score: 9.5 },
];

const DEMO_CYCLE = [0, 1, 2, 3, 2, 1];

function createScoreCard(els, chart) {
  let timer = null;
  let cursor = 0;

  const cardClass = (family) => CARD_CLASS.replace("{family}", family);

  function paintStep(step) {
    els.card.className = cardClass(TIER_CLASS[step.level]);
    els.figure.textContent = step.band;
    els.word.textContent = step.level;
    els.gauge.setAttribute(
      "aria-label",
      `Scale: ${step.level}, ${step.band} out of 10`,
    );
    chart.pointNeedle(els.needleRotate, step.score);
  }

  function stopDemo() {
    if (timer) window.clearInterval(timer);
    timer = null;
  }

  function startDemo(options = {}) {
    stopDemo();

    els.figure.classList.add("score-band");
    els.figure.style.color = "";
    els.figure.style.textShadow = "none";
    els.word.hidden = false;
    els.gauge.style.opacity = "1";
    els.needle.removeAttribute("hidden");
    els.note.textContent = options.note || DEMO_NOTE;
    chart.drawGauge(els.arcs, true);

    cursor = 0;
    paintStep(DEMO_STEPS[DEMO_CYCLE[0]]);

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    timer = window.setInterval(() => {
      cursor = (cursor + 1) % DEMO_CYCLE.length;
      paintStep(DEMO_STEPS[DEMO_CYCLE[cursor]]);
    }, options.interval || DEMO_INTERVAL_MS);
  }

  function reset({ note } = {}) {
    stopDemo();
    els.card.className = cardClass("fam-purple");
    els.figure.classList.remove("score-band");
    els.figure.textContent = NO_SCORE_GLYPH;
    els.figure.style.color = "var(--color-muted)";
    els.figure.style.textShadow = "none";
    els.word.hidden = true;
    els.gauge.setAttribute("aria-label", "No score yet");
    els.gauge.style.opacity = "1";
    els.needle.setAttribute("hidden", "");
    els.note.textContent = note || IDLE_NOTE;
    chart.drawGauge(els.arcs, false);
  }

  function fill(overall, { note } = {}) {
    stopDemo();
    els.figure.classList.remove("score-band");
    els.card.className = cardClass(TIER_CLASS[overall.tier] || "fam-purple");
    els.figure.textContent = formatScore(overall.score);
    els.figure.style.color = "";
    els.figure.style.textShadow = "";
    els.word.textContent = overall.tier;
    els.word.hidden = false;
    els.note.textContent =
      note || `Grade ${overall.grade} · reached the ${overall.tier} level`;

    chart.pointNeedle(els.needleRotate, overall.score);
    els.needle.removeAttribute("hidden");
    els.gauge.style.opacity = "1";
    els.gauge.setAttribute(
      "aria-label",
      `Score ${formatScore(overall.score)} out of 10, ${overall.tier}`,
    );
    chart.drawGauge(els.arcs, true);
  }

  return { startDemo, stopDemo, reset, fill };
}

export { createScoreCard };
