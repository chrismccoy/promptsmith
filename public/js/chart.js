import {
  TIER_ORDER,
  SHORT_NAMES,
  NOT_APPLICABLE,
  formatScore,
  PALETTE_TOKENS,
  CHART_INK_TOKENS,
  resolvePalette,
  resolveTokenMap,
} from "./constants.js";
import { el, svgEl, clear } from "./dom.js";

const CHART = {
  left: 34,
  right: 690,
  plotRight: 686,
  top: 30,
  baseline: 214,
  barWidth: 52,
  gridLines: [30, 76, 122, 168, 214],
  axisTicks: [
    ["10", 4, 35],
    ["5", 8, 127],
    ["1", 8, 219],
  ],
  labelOffset: 26,
  minBarHeight: 14,
  naBarRatio: 0.08,
  gaugePivot: [100, 100],
};

function scoreRatio(score) {
  return Math.max(0, Math.min(1, (score - 1) / 9));
}

const GAUGE_BAND_EDGES = [1, 4, 7, 9, 10];

function needleDegrees(score) {
  const bands = GAUGE_BAND_EDGES.length - 1;
  const value = Math.max(
    GAUGE_BAND_EDGES[0],
    Math.min(GAUGE_BAND_EDGES[bands], score),
  );

  let band = 0;
  while (band < bands - 1 && value >= GAUGE_BAND_EDGES[band + 1]) band += 1;

  const within =
    (value - GAUGE_BAND_EDGES[band]) /
    (GAUGE_BAND_EDGES[band + 1] - GAUGE_BAND_EDGES[band]);
  return -90 + ((band + within) / bands) * 180;
}

function barGap(count) {
  if (count < 2) return 0;
  const plotWidth = CHART.plotRight - CHART.left;
  return (plotWidth - count * barWidthFor(count)) / (count - 1);
}

function barWidthFor(count) {
  const plotWidth = CHART.plotRight - CHART.left;
  return Math.min(CHART.barWidth, plotWidth / Math.max(1, count));
}

function barGeometry(dimension, index, count) {
  const notApplicable = dimension.level === NOT_APPLICABLE;
  const ratio = notApplicable ? CHART.naBarRatio : scoreRatio(dimension.score);
  const height = Math.max(
    CHART.minBarHeight,
    (CHART.baseline - CHART.top) * ratio,
  );
  return {
    notApplicable,
    height,
    width: barWidthFor(count),
    x: CHART.left + index * (barWidthFor(count) + barGap(count)),
    y: CHART.baseline - height,
  };
}

function chartLabel(dimensions) {
  return dimensions
    .map(
      (d) =>
        `${d.name}: ${d.level === NOT_APPLICABLE ? "not applicable" : `${formatScore(d.score)} out of 10`}`,
    )
    .join(". ");
}

function createChart({ palette, ink }) {
  const GAUGE_ARC_PATHS = [
    "M20 100a80 80 0 0 1 22.6-55.8",
    "M52 34.4A80 80 0 0 1 92 21",
    "M108 21a80 80 0 0 1 40 13.4",
    "M157.4 44.2A80 80 0 0 1 180 100",
  ];
  const arcs = GAUGE_ARC_PATHS.map((d, i) => ({
    d,
    face: palette[TIER_ORDER[i]].face,
    edge: palette[TIER_ORDER[i]].edge,
  }));

  function drawGauge(target, active) {
    clear(target);

    if (active) {
      const shadow = svgEl("g", { transform: "translate(0,7)" });
      arcs.forEach(({ d, edge }) => {
        shadow.appendChild(
          svgEl("path", {
            d,
            stroke: edge,
            "stroke-width": 17,
            fill: "none",
            "stroke-linecap": "round",
          }),
        );
      });
      target.appendChild(shadow);
    }

    arcs.forEach(({ d, face }) => {
      target.appendChild(
        svgEl("path", {
          d,
          stroke: active ? face : ink.gaugeEmpty,
          "stroke-width": 17,
          fill: "none",
          "stroke-linecap": "round",
        }),
      );
    });
  }

  function barBody(target, { x, y, width, height, notApplicable }, colors) {
    target.appendChild(
      svgEl("rect", { x, y, width, height, rx: 16, fill: colors.edge }),
    );

    const inset = Math.min(9, height * 0.2);
    target.appendChild(
      svgEl("rect", {
        x,
        y,
        width,
        height: Math.max(4, height - inset),
        rx: 16,
        fill: notApplicable ? colors.tintedge : colors.face,
      }),
    );
  }

  function barGloss(target, { x, y, width }) {
    target.appendChild(
      svgEl("rect", {
        x: x + 8,
        y: y + 6,
        width: width - 16,
        height: 5,
        rx: 2.5,
        fill: "rgba(255,255,255,.55)",
      }),
    );
  }

  function barValueLabel(
    target,
    { x, y, width, notApplicable },
    dimension,
    colors,
  ) {
    const value = svgEl("text", {
      x: x + width / 2,
      y: y - 9,
      "text-anchor": "middle",
      "font-family": '"Baloo 2", sans-serif',
      "font-size": 17,
      "font-weight": 800,
      fill: colors.edge,
    });
    value.textContent = notApplicable ? "n/a" : formatScore(dimension.score);
    target.appendChild(value);
  }

  function barNameLabel(target, { x, width }, dimension) {
    const name = svgEl("text", {
      x: x + width / 2,
      y: CHART.baseline + CHART.labelOffset,
      "text-anchor": "middle",
      "font-family": "Nunito, sans-serif",
      "font-size": 14,
      "font-weight": 700,
      fill: ink.label,
    });
    name.textContent = SHORT_NAMES[dimension.key] || dimension.name;
    target.appendChild(name);
  }

  function drawBar(target, dimension, index, count) {
    const shown = palette[dimension.level]
      ? dimension
      : { ...dimension, level: NOT_APPLICABLE };
    const colors = palette[shown.level];
    const box = barGeometry(shown, index, count);

    barBody(target, box, colors);
    barGloss(target, box);
    barValueLabel(target, box, shown, colors);
    barNameLabel(target, box, shown);
  }

  function drawGrid(target) {
    const grid = svgEl("g", {
      stroke: ink.grid,
      "stroke-width": 3,
      "stroke-linecap": "round",
    });
    CHART.gridLines.forEach((y) => {
      grid.appendChild(
        svgEl("line", { x1: CHART.left, y1: y, x2: CHART.right, y2: y }),
      );
    });
    target.appendChild(grid);

    const axis = svgEl("g", {
      fill: ink.axis,
      "font-family": "Nunito, sans-serif",
      "font-size": 14,
      "font-weight": 700,
    });
    CHART.axisTicks.forEach(([label, x, y]) => {
      const text = svgEl("text", { x, y });
      text.textContent = label;
      axis.appendChild(text);
    });
    target.appendChild(axis);
  }

  function renderLegend(target) {
    clear(target);
    [...TIER_ORDER]
      .reverse()
      .concat(NOT_APPLICABLE)
      .forEach((level) => {
        const item = el(
          "span",
          "flex items-center gap-[7px] text-[13.5px] text-ink",
        );
        const dot = el("span", "h-[13px] w-[13px] rounded-full");
        dot.style.background = palette[level].face;
        dot.style.boxShadow = `0 3px 0 ${palette[level].edge}`;
        item.append(
          dot,
          document.createTextNode(
            level === NOT_APPLICABLE ? "Not applicable" : level,
          ),
        );
        target.appendChild(item);
      });
  }

  function renderChart(chartEl, legendEl, dimensions) {
    clear(chartEl);
    drawGrid(chartEl);
    dimensions.forEach((dimension, index) =>
      drawBar(chartEl, dimension, index, dimensions.length),
    );
    chartEl.setAttribute("aria-label", chartLabel(dimensions));
    renderLegend(legendEl);
  }

  function pointNeedle(needleRotateEl, score) {
    needleRotateEl.setAttribute(
      "transform",
      `rotate(${needleDegrees(score).toFixed(1)})`,
    );
  }

  return { drawGauge, renderChart, pointNeedle };
}

function createChartFromDocument() {
  const rootStyle = window.getComputedStyle(document.documentElement);
  const readToken = (name) =>
    rootStyle.getPropertyValue(`--color-${name}`).trim();
  return createChart({
    palette: resolvePalette(PALETTE_TOKENS, readToken),
    ink: resolveTokenMap(CHART_INK_TOKENS, readToken),
  });
}

export {
  CHART,
  GAUGE_BAND_EDGES,
  scoreRatio,
  needleDegrees,
  barGap,
  barGeometry,
  chartLabel,
  createChart,
  createChartFromDocument,
};
