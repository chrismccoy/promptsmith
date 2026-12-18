import { createChartFromDocument } from "./chart.js";
import { createScoreCard, DEMO_NOTE } from "./score-card.js";
import { TIER_CLASS, formatScore } from "./constants.js";

export function railState({ score, count }) {
  if (score === null || score === undefined)
    return { kind: "demo", note: DEMO_NOTE };

  const evaluations = count === 1 ? "1 evaluation" : `${count} evaluations`;
  return { kind: "average", note: `Your average across ${evaluations}.` };
}

function figuresOn(card) {
  const raw = card.dataset.railScore;
  const score = raw === "" || raw === undefined ? null : Number(raw);
  const tier = card.dataset.railTier || "";
  const usable =
    score !== null && Number.isFinite(score) && Object.hasOwn(TIER_CLASS, tier);
  return {
    score: usable ? score : null,
    count: Number(card.dataset.railCount || 0),
    grade: card.dataset.railGrade || "",
    tier,
  };
}

function paint() {
  const card = document.getElementById("score-card");
  if (!card) return;

  const els = {
    card,
    figure: document.getElementById("score-figure"),
    word: document.getElementById("score-word"),
    note: document.getElementById("score-note"),
    gauge: document.getElementById("gauge"),
    arcs: document.getElementById("gauge-arcs"),
    needle: document.getElementById("gauge-needle"),
    needleRotate: document.getElementById("gauge-needle-rotate"),
  };
  if (Object.values(els).some((el) => !el)) return;

  const chart = createChartFromDocument();

  const figures = figuresOn(card);
  const state = railState(figures);
  const scoreCard = createScoreCard(els, chart);

  if (state.kind === "demo") {
    scoreCard.startDemo({ note: state.note });
    return;
  }

  scoreCard.fill(
    { score: figures.score, grade: figures.grade, tier: figures.tier },
    { note: state.note },
  );
  els.gauge.setAttribute(
    "aria-label",
    `Average score ${formatScore(figures.score)} out of 10`,
  );
}

paint();
