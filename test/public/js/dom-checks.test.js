import test, { after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT_DIR } from "../../../lib/root.js";

const base = ROOT_DIR;

const dom = new JSDOM("<!doctype html><body></body>");
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.getComputedStyle = dom.window.getComputedStyle;
const warnings = [];
const realWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(" "));
after(() => {
  console.warn = realWarn;
});

const load = (name) =>
  import(pathToFileURL(path.join(base, "public/js", `${name}.js`)).href);
const render = await load("render");
const chart = await load("chart");
const domHelpers = await load("dom");
const constants = await load("constants");

const levels = constants.DEFAULT_TIER_BANDS;
const data = (overrides = {}) => ({
  overall: { score: 7.5, grade: "C", tier: "Advanced", summary: "s" },
  dimensions: constants.DIMENSIONS.map((d) => ({
    key: d.key,
    name: d.title,
    score: 7,
    level: "Advanced",
    evidence: "e",
    explanation: "x",
    improvement: "i",
  })),
  structural_risks: [],
  ...overrides,
});

test('render: a tier missing from the bands is not "0 of N levels cleared"', () => {
  const target = document.createElement("div");
  render.renderMetrics(
    target,
    data({
      overall: { score: 7.5, grade: "C", tier: "Mystery", summary: "s" },
    }),
    levels,
  );
  assert.ok(
    !/0 of \d+ levels cleared/.test(target.textContent),
    `got: ${target.textContent}`,
  );
});

test("render: missing structural_risks does not throw", () => {
  const target = document.createElement("div");
  const body = data();
  delete body.structural_risks;
  render.renderMetrics(target, body, levels);
});

test("render: an unknown finding kind fails with a clear error", () => {
  let message = "";
  try {
    render.renderFindings(
      document.createElement("div"),
      document.createElement("span"),
      [{ label: "l" }],
      "nonsense",
    );
  } catch (error) {
    message = error.message;
  }
  assert.ok(
    /unknown finding kind/.test(message),
    `got: ${message || "no error"}`,
  );
});

test("render: missing items render the empty message", () => {
  const target = document.createElement("div");
  render.renderFindings(
    target,
    document.createElement("span"),
    undefined,
    "strengths",
  );
  assert.ok(target.textContent.length > 0, "nothing rendered");
});

const palette = Object.fromEntries(
  [
    ...(constants.TIER_ORDER ?? [
      "Novice",
      "Intermediate",
      "Advanced",
      "Expert",
    ]),
    "N/A",
  ].map((tier) => [tier, { face: "#111", edge: "#222", tintedge: "#333" }]),
);
const ink = { grid: "#ccc", axis: "#999", label: "#666", gaugeEmpty: "#eee" };

test("chart: an unknown level is drawn as n/a, not with its score", () => {
  const { renderChart } = chart.createChart({ palette, ink });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const legend = document.createElement("div");
  renderChart(svg, legend, [
    { key: "a", name: "A", score: 9.2, level: "Bogus" },
  ]);
  const labels = [...svg.querySelectorAll("text")].map(
    (node) => node.textContent,
  );
  assert.ok(labels.includes("n/a"), `labels: ${labels.join(", ")}`);
  assert.ok(!labels.includes("9.2"), `labels: ${labels.join(", ")}`);
});

test("chart: 14 bars do not overlap", () => {
  for (let index = 0; index < 13; index += 1) {
    const left = chart.barGeometry({ score: 5, level: "Advanced" }, index, 14);
    const right = chart.barGeometry(
      { score: 5, level: "Advanced" },
      index + 1,
      14,
    );
    assert.ok(
      left.x + left.width <= right.x + 1e-9,
      `bar ${index} overlaps bar ${index + 1}`,
    );
  }
  assert.ok(chart.barGap(14) >= 0, `gap ${chart.barGap(14)}`);
});

test("chart: 8 bars keep the full design width", () => {
  assert.ok(
    chart.barGeometry({ score: 5, level: "Advanced" }, 0, 8).width ===
      chart.CHART.barWidth,
    "narrowed",
  );
});

test("dom: an unknown icon warns", () => {
  warnings.length = 0;
  domHelpers.icon("no-such-icon");
  assert.ok(
    warnings.some((line) => /unknown icon/.test(line)),
    `warnings: ${warnings.join(" | ")}`,
  );
});

test("dom: inherited attrs are not set as attributes", () => {
  const attrs = Object.create({ inherited: "x" });
  attrs.own = "y";
  const node = domHelpers.svgEl("g", attrs);
  assert.ok(
    node.getAttribute("own") === "y" && !node.hasAttribute("inherited"),
    "inherited key was set",
  );
});

function galleryPage(figures) {
  const page = new JSDOM(
    `<!doctype html><body>
      ${figures}
      <div id="lightbox" hidden>
        <img id="lb-image"><span id="lb-counter"></span><h2 id="lb-title"></h2><p id="lb-caption"></p>
        <a id="lb-save" href="#">save</a><div id="lb-strip"></div>
        <button id="lb-close">x</button><button id="lb-prev">&lt;</button><button id="lb-next">&gt;</button>
      </div></body>`,
    { runScripts: "outside-only", pretendToBeVisual: true },
  );
  const source = fs.readFileSync(
    path.join(base, "public/screenshots/js/gallery.js"),
    "utf8",
  );
  let error = null;
  try {
    page.window.eval(source);
  } catch (caught) {
    error = caught;
  }
  return { page, error };
}
const figure = (n) =>
  `<figure data-shot data-title="T${n}"><a href="/s/${n}.png">shot ${n}</a></figure>`;

test("gallery: a figure without a link is skipped, not a crash", () => {
  const { error } = galleryPage(`<figure data-shot></figure>${figure(1)}`);
  assert.ok(!error, `threw: ${error?.message}`);
});

test("gallery: a missing control leaves the page alone", () => {
  const page = new JSDOM(
    `<!doctype html><body>${figure(1)}<div id="lightbox" hidden></div></body>`,
    {
      runScripts: "outside-only",
    },
  );
  const source = fs.readFileSync(
    path.join(base, "public/screenshots/js/gallery.js"),
    "utf8",
  );
  page.window.eval(source);
});

test("gallery: opening moves focus to the close button", () => {
  const { page } = galleryPage(figure(1) + figure(2));
  const { document: doc, MouseEvent } = page.window;
  doc
    .querySelector("figure a")
    .dispatchEvent(
      new MouseEvent("click", { bubbles: true, button: 0, cancelable: true }),
    );
  assert.ok(!doc.getElementById("lightbox").hidden, "lightbox did not open");
  assert.ok(
    doc.activeElement === doc.getElementById("lb-close"),
    `focus on ${doc.activeElement?.id || doc.activeElement?.tagName}`,
  );
});

test("gallery: Tab from the last control wraps to the first", () => {
  const { page } = galleryPage(figure(1) + figure(2));
  const { document: doc, MouseEvent, KeyboardEvent } = page.window;
  doc
    .querySelector("figure a")
    .dispatchEvent(
      new MouseEvent("click", { bubbles: true, button: 0, cancelable: true }),
    );
  const focusable = [
    ...doc.getElementById("lightbox").querySelectorAll("a[href], button"),
  ];
  focusable.at(-1).focus();
  const tab = new KeyboardEvent("keydown", {
    key: "Tab",
    bubbles: true,
    cancelable: true,
  });
  doc.dispatchEvent(tab);
  assert.ok(
    tab.defaultPrevented && doc.activeElement === focusable[0],
    `focus on ${doc.activeElement?.id || doc.activeElement?.tagName}`,
  );
});
