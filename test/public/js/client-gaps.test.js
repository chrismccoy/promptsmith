import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT_DIR } from "../../../lib/root.js";

const dom = new JSDOM("<!doctype html><body></body>", {
  pretendToBeVisual: true,
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.getComputedStyle = dom.window.getComputedStyle;
dom.window.matchMedia = () => ({
  matches: true,
  addEventListener() {},
  removeEventListener() {},
});

const load = (name, query = "") =>
  import(
    pathToFileURL(path.join(ROOT_DIR, "public/js", `${name}.js`)).href + query
  );
const { createUploadUi } = await load("upload-ui");
const { createNav } = await load("nav");
const { createEditor } = await load("editor");
const { createScoreCard } = await load("score-card");
const { NO_SCORE_GLYPH } = await load("constants");

function windowListenersAddedBy(fn) {
  const original = window.addEventListener;
  let count = 0;
  window.addEventListener = function counted(...args) {
    count += 1;
    return original.apply(this, args);
  };
  try {
    fn();
  } finally {
    window.addEventListener = original;
  }
  return count;
}

const element = (tag = "div") => document.createElement(tag);

test("the upload listeners are added once, however often listen() is called", () => {
  const ui = createUploadUi({
    els: {
      button: element("button"),
      input: element("input"),
      dropZone: element(),
      chip: element(),
      name: element(),
      size: element(),
      error: element(),
      clear: element("button"),
    },
    getMaxChars: () => 1000,
    onLoaded: () => {},
  });
  const first = windowListenersAddedBy(() => ui.listen());
  const second = windowListenersAddedBy(() => ui.listen());
  assert.ok(first > 0);
  assert.equal(second, 0);
});

test("the section nav listeners are added once, however often listen() is called", () => {
  const nav = createNav(element("nav"));
  const first = windowListenersAddedBy(() => nav.listen());
  const second = windowListenersAddedBy(() => nav.listen());
  assert.ok(first > 0);
  assert.equal(second, 0);
});

function makeEditor() {
  const els = {};
  for (const key of [
    "form",
    "textarea",
    "charCount",
    "charLimit",
    "analyzeBtn",
    "clearBtn",
    "sampleBtn",
    "input",
    "loading",
    "error",
    "results",
    "newBtn",
    "footnote",
    "pageTitle",
    "pageSub",
    "errorMessage",
    "errorBackBtn",
    "loadingStep",
    "elapsed",
    "metrics",
    "chart",
    "chartLegend",
    "dimensionRows",
    "dimensionCards",
    "structuralRisks",
    "structuralSub",
    "strengths",
    "strengthsCount",
    "risks",
    "risksCount",
    "notes",
    "fixLabel",
    "fixEdit",
    "fixDiff",
    "toggleAllBtn",
    "analyzedPrompt",
    "levelsList",
    "nav",
  ]) {
    els[key] =
      key === "textarea"
        ? element("textarea")
        : element(key.endsWith("Btn") ? "button" : "div");
  }
  els.sourceCard = element("details");
  const shareEls = {};
  for (const key of [
    "card",
    "linkRow",
    "shareBtn",
    "unshareBtn",
    "printBtn",
    "copyBtn",
    "json",
    "md",
    "reviseBtn",
    "deleteForm",
    "error",
  ]) {
    shareEls[key] = element(key.endsWith("Btn") ? "button" : "div");
  }
  shareEls.link = element("input");
  const editor = createEditor({
    els,
    shareEls,
    uploadEls: { clear: element("button"), chip: element() },
    chart: { renderChart: () => {} },
    nav: { build: () => {}, reset: () => {}, listen: () => {} },
    scoreCard: { startDemo: () => {}, reset: () => {}, fill: () => {} },
    uploadUi: { listen: () => {}, clearChip: () => {}, clearError: () => {} },
    render: {
      renderMetrics: () => {},
      renderDimensionRows: () => {},
      renderStructuralRisks: () => {},
      renderFindings: () => {},
      renderNotes: () => {},
      renderFix: () => {},
      renderScoredList: () => {},
      renderLevels: () => {},
    },
  });
  return { editor, els, shareEls };
}

test("a collapsible without a marker toggles without an error", () => {
  const { editor, els } = makeEditor();
  editor.start({ credits: 1 });
  const reported = [];
  const onError = (event) => {
    reported.push(event.error);
    event.preventDefault();
  };
  window.addEventListener("error", onError);
  try {
    els.sourceCard.dispatchEvent(new window.Event("toggle"));
  } finally {
    window.removeEventListener("error", onError);
  }
  assert.deepEqual(reported, []);
});

test("without a clipboard the copy button says to copy by hand", () => {
  const { editor, shareEls } = makeEditor();
  editor.start({ credits: 1 });
  shareEls.link.value = "https://promptsmith.test/s/abc";
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: {},
    configurable: true,
  });
  try {
    shareEls.copyBtn.dispatchEvent(new window.MouseEvent("click"));
    assert.match(shareEls.copyBtn.textContent, /by hand/);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
  }
});

function cardEls() {
  return {
    card: element(),
    figure: element(),
    word: element(),
    note: element(),
    gauge: element(),
    arcs: document.createElementNS("http://www.w3.org/2000/svg", "g"),
    needle: document.createElementNS("http://www.w3.org/2000/svg", "g"),
    needleRotate: document.createElementNS("http://www.w3.org/2000/svg", "g"),
  };
}

test("an empty score card shows the shared no-score glyph", () => {
  const els = cardEls();
  createScoreCard(els, { drawGauge: () => {}, pointNeedle: () => {} }).reset();
  assert.equal(els.figure.textContent, NO_SCORE_GLYPH);
});

async function paintRail(data) {
  const attrs = Object.entries(data)
    .map(([key, value]) => `data-rail-${key}="${value}"`)
    .join(" ");
  document.body.innerHTML = `
    <div id="score-card" ${attrs}>
      <span id="score-figure"></span><span id="score-word"></span><p id="score-note"></p>
      <svg id="gauge"><g id="gauge-arcs"></g><g id="gauge-needle"><g id="gauge-needle-rotate"></g></g></svg>
    </div>`;
  await load("score-rail", `?run=${Math.random()}`);
  return document;
}

test("the rail shows the average score formatted, in its label", async () => {
  const doc = await paintRail({
    score: "7",
    count: "3",
    grade: "C",
    tier: "Advanced",
  });
  assert.match(
    doc.getElementById("gauge").getAttribute("aria-label"),
    /Average score 7\.0 out of 10/,
  );
});

test("a rail score with an unknown tier shows the demo, not a blank word", async () => {
  const doc = await paintRail({
    score: "7",
    count: "3",
    grade: "C",
    tier: "Bogus",
  });
  assert.doesNotMatch(doc.getElementById("score-figure").textContent, /^7/);
  assert.doesNotMatch(
    doc.getElementById("gauge").getAttribute("aria-label") ?? "",
    /Average score/,
  );
});

test("a rail score that is not a number shows the demo, not NaN", async () => {
  const doc = await paintRail({
    score: "abc",
    count: "3",
    grade: "C",
    tier: "Advanced",
  });
  assert.doesNotMatch(doc.body.textContent, /NaN/);
});
