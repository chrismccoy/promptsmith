import test from "node:test";
import assert from "node:assert/strict";
import { loadModuleWithDocument } from "../../helpers/browser-modules.js";
import { TIER_BANDS } from "../../../domain/taxonomy.js";

const chart = await loadModuleWithDocument("chart");

const {
  CHART,
  GAUGE_BAND_EDGES,
  scoreRatio,
  needleDegrees,
  barGap,
  barGeometry,
  chartLabel,
} = chart;
const { createChartFromDocument } = chart;

const dimension = (score, level = "Advanced") => ({
  key: "structure",
  name: "Structure",
  score,
  level,
});

test("a score maps onto the scale and is clamped at both ends", () => {
  assert.equal(scoreRatio(1), 0);
  assert.equal(scoreRatio(10), 1);
  assert.equal(scoreRatio(5.5), 0.5);
  assert.equal(scoreRatio(0), 0, "below the scale clamps to the bottom");
  assert.equal(scoreRatio(99), 1, "above the scale clamps to the top");
});

test("the needle sweeps a half circle across the scale", () => {
  assert.equal(needleDegrees(1), -90);
  assert.equal(needleDegrees(10), 90);
});

test("the needle lands in the arc of the score's own level", () => {
  const quarter = 45;
  const arcOf = (index) => [-90 + index * quarter, -90 + (index + 1) * quarter];

  const cases = [
    [1, 0],
    [2.5, 0],
    [3.9, 0],
    [4, 1],
    [5.5, 1],
    [6.9, 1],
    [7, 2],
    [7.8, 2],
    [8.4, 2],
    [8.9, 2],
    [9, 3],
    [9.5, 3],
    [10, 3],
  ];

  for (const [score, band] of cases) {
    const [from, to] = arcOf(band);
    const degrees = needleDegrees(score);

    assert.ok(
      degrees >= from && degrees <= to,
      `${score} sits at ${degrees.toFixed(1)}, not in ${from}..${to}`,
    );
  }
});

test("the gauge bands are the taxonomy bands, closed up", () => {
  const edges = [...TIER_BANDS.map((band) => band.min), TIER_BANDS.at(-1).max];

  assert.deepEqual(GAUGE_BAND_EDGES, edges);
});

test("eight bars fill the plot area exactly", () => {
  const count = 8;
  const gap = barGap(count);
  const last = barGeometry(dimension(8), count - 1, count);
  assert.ok(gap > 0, "bars must not overlap");
  assert.equal(
    Math.round(last.x + last.width),
    CHART.plotRight,
    "the last bar should end at the right edge of the plot",
  );
  assert.equal(barGeometry(dimension(8), 0, count).x, CHART.left);
});

test("a single bar does not divide by zero", () => {
  assert.equal(barGap(1), 0);
  assert.ok(Number.isFinite(barGeometry(dimension(8), 0, 1).x));
});

test("bar height tracks the score and sits on the baseline", () => {
  const low = barGeometry(dimension(2), 0, 8);
  const high = barGeometry(dimension(9.5), 0, 8);
  assert.ok(high.height > low.height);
  assert.equal(Math.round(low.y + low.height), CHART.baseline);
  assert.equal(Math.round(high.y + high.height), CHART.baseline);
  assert.ok(high.y >= CHART.top - 1, "a top score must not overflow the plot");
});

test("a bar never collapses to nothing at the bottom of the scale", () => {
  assert.ok(barGeometry(dimension(1), 0, 8).height >= CHART.minBarHeight);
});

test("an N/A dimension gets a stub bar rather than its neutral score height", () => {
  const na = barGeometry(dimension(5, "N/A"), 0, 8);
  const scored = barGeometry(dimension(5), 0, 8);
  assert.equal(na.notApplicable, true);
  assert.ok(na.height < scored.height, "N/A must not look like a mid score");
  assert.ok(na.height >= CHART.minBarHeight);
});

test("the accessible label reads every dimension, N/A included", () => {
  const label = chartLabel([
    { name: "Structure", score: 5, level: "N/A" },
    { name: "Constraints", score: 8.4, level: "Advanced" },
  ]);
  assert.equal(label, "Structure: not applicable. Constraints: 8.4 out of 10");
  assert.ok(
    !label.includes("5 out of 10"),
    "the pinned N/A score must not be announced",
  );
});

test("the needle turns about the dial, and stays inside the gauge", () => {
  const written = [];
  const element = {
    setAttribute: (name, value) => written.push([name, value]),
  };
  const palette = { Novice: {}, Intermediate: {}, Advanced: {}, Expert: {} };
  const { pointNeedle } = chart.createChart({ palette, ink: {} });

  pointNeedle(element, 9.1);

  assert.deepEqual(written[0], [
    "transform",
    `rotate(${needleDegrees(9.1).toFixed(1)})`,
  ]);
  assert.ok(
    !/rotate\([^)]*\s/.test(written[0][1]),
    "no centre in the attribute",
  );

  const [cx, cy] = CHART.gaugePivot;
  for (let score = 1; score <= 10; score += 0.5) {
    const radians = (needleDegrees(score) * Math.PI) / 180;
    for (const [x, y] of [
      [96, 38],
      [104, 38],
    ]) {
      const tipX =
        cx + (x - cx) * Math.cos(radians) - (y - cy) * Math.sin(radians);
      const tipY =
        cy + (x - cx) * Math.sin(radians) + (y - cy) * Math.cos(radians);

      assert.ok(
        tipX >= 0 && tipX <= 200,
        `x ${tipX.toFixed(1)} at score ${score}`,
      );
      assert.ok(
        tipY >= 0 && tipY <= 116,
        `y ${tipY.toFixed(1)} at score ${score}`,
      );
    }
  }
});

test("a chart can be built from the page it will be drawn on", () => {
  const asked = [];
  globalThis.window = {
    getComputedStyle: () => ({
      getPropertyValue: (name) => {
        asked.push(name);
        return " #123456 ";
      },
    }),
  };
  globalThis.document.documentElement = {};

  const built = createChartFromDocument();

  assert.equal(typeof built.drawGauge, "function");
  assert.equal(typeof built.renderChart, "function");
  assert.ok(
    asked.every((name) => name.startsWith("--color-")),
    "tokens are read by their --color- name, as the stylesheet writes them",
  );
  assert.ok(asked.length > 4, "a palette and an ink map, not one lookup");
  delete globalThis.window;
});
