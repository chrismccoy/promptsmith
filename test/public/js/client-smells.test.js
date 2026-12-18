import test from "node:test";
import assert from "node:assert/strict";
import {
  loadModule,
  loadModuleWithDocument,
} from "../../helpers/browser-modules.js";
import {
  DIMENSIONS as SERVER_DIMENSIONS,
  TIER_BANDS,
} from "../../../domain/taxonomy.js";

const { createEditor } = await loadModule("editor");
const constants = await loadModule("constants");
const { railState } = await loadModuleWithDocument("score-rail");
const { DEMO_NOTE } = await loadModuleWithDocument("score-card");

function node(extra = {}) {
  return {
    value: "",
    textContent: "",
    hidden: false,
    disabled: false,
    open: false,
    href: "",
    action: "",
    style: {},
    classList: { add() {}, remove() {} },
    listeners: {},
    addEventListener(name, fn) {
      this.listeners[name] = fn;
    },
    querySelector: () => node(),
    querySelectorAll: () => [],
    focus() {},
    select() {},
    setAttribute() {},
    removeAttribute() {},
    ...extra,
  };
}

function makeEditor({ shareEls = { card: node() } } = {}) {
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
  };
  globalThis.document = { getElementById: () => null };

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
    "sourceCard",
    "levelsList",
    "nav",
  ]) {
    els[key] = node();
  }
  for (const key of [
    "link",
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
    shareEls[key] = shareEls[key] ?? node();
  }

  const drawn = [];
  const editor = createEditor({
    els,
    shareEls,
    uploadEls: { clear: node(), chip: node({ hidden: true }) },
    chart: { renderChart: () => drawn.push("chart") },
    nav: { build: () => {}, reset: () => {}, listen: () => {} },
    scoreCard: {
      startDemo: () => {},
      reset: () => {},
      fill: (o) => drawn.push(o),
    },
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
  return { editor, els, shareEls, drawn };
}

const RESULT = {
  public_id: "abc123",
  overall: { score: 8.4, grade: "B", tier: "Advanced", summary: "s" },
  dimensions: [],
  strengths: [],
  risks: [],
  structural_risks: [],
  top_improvement: {},
};

test("loading other text forgets the saved prompt it no longer is", () => {
  const { editor } = makeEditor();
  editor.start({ credits: 3 });
  editor.setPromptId("saved-1");
  editor.setPrompt("something else entirely");
  assert.equal(editor.evaluationBody("x").prompt_id, undefined);
});

test("an OK answer that is not JSON is a server error, not a lost connection", async () => {
  const { editor, els } = makeEditor();
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => {
      throw new SyntaxError("Unexpected token <");
    },
  });
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
  };
  editor.start({ credits: 3 });
  els.textarea.value = "a prompt";
  await editor.analyze({ preventDefault() {} });
  assert.doesNotMatch(els.errorMessage.textContent, /connection/i);
  assert.equal(els.error.hidden, false);
});

test("the last credit disables the button even on a page without a badge", async () => {
  const { editor, els } = makeEditor();
  globalThis.document = { getElementById: () => null };
  globalThis.fetch = async () => ({ ok: true, json: async () => RESULT });
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
    history: { replaceState() {} },
  };
  editor.start({ credits: 1 });
  els.textarea.value = "a prompt";
  await editor.analyze({ preventDefault() {} });
  editor.updateCharCount();
  assert.equal(els.analyzeBtn.disabled, true);
});

test("the editor exposes showError for app.js", () => {
  const { editor, els } = makeEditor();
  editor.showError("That saved prompt could not be loaded.");
  assert.equal(
    els.errorMessage.textContent,
    "That saved prompt could not be loaded.",
  );
});

test("the browser copy of the dimensions matches the server taxonomy", () => {
  assert.deepEqual(
    constants.DIMENSIONS.map((dimension) => dimension.key),
    SERVER_DIMENSIONS.map((dimension) => dimension.key),
  );
  assert.deepEqual(
    constants.DEFAULT_TIER_BANDS.map(({ tier, label }) => ({ tier, label })),
    TIER_BANDS.map(({ tier, label }) => ({ tier, label })),
  );
});

test("the rail and the card share one demo note", () => {
  assert.equal(railState({ score: null, count: 0 }).note, DEMO_NOTE);
});
