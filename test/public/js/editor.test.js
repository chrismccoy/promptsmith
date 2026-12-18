import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "../../helpers/browser-modules.js";

const { createEditor } = await loadModule("editor");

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

test("the submit button is off with an empty editor, and on once there is a prompt", () => {
  const { editor, els } = makeEditor();
  editor.start({ credits: 3 });

  assert.equal(els.analyzeBtn.disabled, true, "nothing to evaluate");

  els.textarea.value = "a prompt worth evaluating";
  editor.updateCharCount();

  assert.equal(els.analyzeBtn.disabled, false);
  assert.equal(els.clearBtn.hidden, false, "and there is something to clear");
});

test("a prompt past the published limit cannot be submitted", () => {
  const { editor, els } = makeEditor();
  editor.start({ credits: 3 });
  editor.applyServerConfig({ maxPromptChars: 10 });

  els.textarea.value = "x".repeat(11);
  editor.updateCharCount();

  assert.equal(
    els.analyzeBtn.disabled,
    true,
    "the server would refuse it anyway",
  );
});

test("an empty balance disables the button whatever is typed", () => {
  const { editor, els } = makeEditor();
  editor.start({ credits: 0 });

  els.textarea.value = "a prompt";
  editor.updateCharCount();

  assert.equal(
    els.analyzeBtn.disabled,
    true,
    "an attempt would be refused with 402",
  );
});

test("a submission names its parent, or its saved prompt, but never both", () => {
  const { editor } = makeEditor();
  editor.start();

  assert.deepEqual(editor.evaluationBody("p"), { prompt: "p" });

  editor.setPromptId("lib-1");
  assert.deepEqual(editor.evaluationBody("p"), {
    prompt: "p",
    prompt_id: "lib-1",
  });

  editor.setParentId("rev-1");
  assert.deepEqual(
    editor.evaluationBody("p"),
    { prompt: "p", parent_id: "rev-1" },
    "a revision wins: the server refuses both and this is what keeps a client correct",
  );
});

test("a finished evaluation is rendered and the credit it spent is taken off", async () => {
  const { editor, els, drawn } = makeEditor();
  const balance = node({ textContent: "3" });
  globalThis.document = {
    getElementById: (id) => (id === "credit-balance" ? balance : null),
  };
  globalThis.fetch = async () => ({ ok: true, json: async () => RESULT });
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
    history: { replaceState() {} },
  };

  editor.start({ credits: 3 });
  els.textarea.value = "a prompt";
  await editor.analyze({ preventDefault() {} });

  assert.deepEqual(drawn[0], RESULT.overall, "the score card was filled");
  assert.equal(
    balance.textContent,
    "2",
    "the balance the page was rendered with is one out of date",
  );
  assert.equal(els.results.hidden, false);
});

test("a refused evaluation shows what the server said and keeps the prompt", async () => {
  const { editor, els } = makeEditor();
  globalThis.document = { getElementById: () => null };
  globalThis.fetch = async () => ({
    ok: false,
    json: async () => ({ error: "Out of credits." }),
  });
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
  };

  editor.start();
  els.textarea.value = "a prompt";
  await editor.analyze({ preventDefault() {} });

  assert.equal(els.errorMessage.textContent, "Out of credits.");
  assert.equal(els.error.hidden, false);
  assert.equal(
    els.textarea.value,
    "a prompt",
    "nothing was saved, so nothing is thrown away",
  );
});

test("a dropped connection says so rather than blaming the prompt", async () => {
  const { editor, els } = makeEditor();
  globalThis.document = { getElementById: () => null };
  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
  };

  editor.start();
  els.textarea.value = "a prompt";
  await editor.analyze({ preventDefault() {} });

  assert.match(els.errorMessage.textContent, /connection/i);
});

test("a revision navigates to the comparison rather than rendering in place", async () => {
  const { editor, els, drawn } = makeEditor();
  let went = null;
  globalThis.document = { getElementById: () => null };
  globalThis.fetch = async () => ({ ok: true, json: async () => RESULT });
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
    location: {
      assign: (url) => {
        went = url;
      },
    },
  };

  editor.start();
  editor.setParentId("rev-1");
  els.textarea.value = "a revised prompt";
  await editor.analyze({ preventDefault() {} });

  assert.equal(
    went,
    "/e/abc123",
    "the comparison it was made to see is server-rendered",
  );
  assert.deepEqual(drawn, [], "and nothing was drawn in place");
});

test("an empty prompt is not submitted at all", async () => {
  const { editor, els } = makeEditor();
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return { ok: true, json: async () => RESULT };
  };
  globalThis.document = { getElementById: () => null };
  globalThis.window = {
    scrollTo() {},
    setInterval: () => 1,
    clearInterval() {},
  };

  editor.start();
  els.textarea.value = "   ";
  await editor.analyze({ preventDefault() {} });

  assert.equal(called, false, "whitespace is not a prompt");
});

test("the share controls are wired on a page that owns its result", async () => {
  const { editor, shareEls } = makeEditor();
  editor.start();

  for (const control of ["shareBtn", "unshareBtn", "printBtn", "copyBtn"]) {
    assert.equal(
      typeof shareEls[control].listeners.click,
      "function",
      `${control} has no click listener`,
    );
  }
});

test("a shared page wires no share controls, because it has none", () => {
  const { editor } = makeEditor({ shareEls: {} });

  assert.doesNotThrow(() => editor.start());
});

test("minting a link shows it, and revoking hides it again", async () => {
  const { editor, shareEls } = makeEditor();
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ url: "https://x.test/s/tok" }),
  });
  editor.start();
  editor.renderResults(RESULT, "a prompt");

  await shareEls.shareBtn.listeners.click();
  assert.equal(shareEls.link.value, "https://x.test/s/tok");
  assert.equal(shareEls.linkRow.hidden, false);
  assert.equal(shareEls.shareBtn.hidden, true);

  await shareEls.unshareBtn.listeners.click();
  assert.equal(shareEls.linkRow.hidden, true);
  assert.equal(shareEls.shareBtn.hidden, false);
});
