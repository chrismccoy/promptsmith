import {
  LOADING_STEPS,
  NAV_INPUT,
  NAV_RESULTS,
  SAMPLE_PROMPT,
  formatCount,
} from "./constants.js";

const GENERIC_ERROR =
  "Something went wrong while analyzing your prompt. Please try again.";
const OFFLINE_ERROR =
  "Could not reach the review service. Check your connection and try again.";
const LOADING_STEP_MS = 2600;

export function createEditor({
  els,
  shareEls,
  uploadEls,
  chart,
  nav,
  scoreCard,
  uploadUi,
  render,
  tierBands = [],
}) {
  let maxChars = null;
  let levels = tierBands;
  let currentId = null;
  let creditsLeft = 0;
  let loadingTimer = null;
  let elapsedTimer = null;
  let parentId = null;
  let promptId = null;

  function enterState(state) {
    if (els.footnote) els.footnote.hidden = state === "loading";
    els.input.hidden = state !== "input";
    els.loading.hidden = state !== "loading";
    els.error.hidden = state !== "error";
    els.results.hidden = state !== "results";
    if (els.newBtn) els.newBtn.hidden = state !== "results";

    if (state === "input") {
      els.pageTitle.textContent = "Evaluate a prompt";
      els.pageSub.textContent = "Paste it, drop a file, or upload one.";
      nav.build(NAV_INPUT);
      scoreCard.startDemo();
    } else if (state === "results") {
      nav.build(NAV_RESULTS);
    } else {
      nav.reset();
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateCharCount() {
    const length = els.textarea.value.length;
    const overLimit = maxChars !== null && length > maxChars;
    els.charCount.textContent = formatCount(length);
    els.analyzeBtn.disabled = length === 0 || overLimit || creditsLeft === 0;
    els.clearBtn.hidden = length === 0;
  }

  function setPrompt(text) {
    promptId = null;
    els.textarea.value = text;
    uploadUi.clearChip();
    uploadUi.clearError();
    updateCharCount();
    els.textarea.focus();
  }

  function startLoading() {
    scoreCard.startDemo({
      note: "Working out where your prompt lands.",
      interval: 1000,
    });
    els.pageTitle.textContent = "Evaluating your prompt";
    els.pageSub.textContent =
      "Eight dimensions, one pass. This usually takes about a minute.";

    let step = 0;
    els.loadingStep.textContent = LOADING_STEPS[0];
    loadingTimer = window.setInterval(() => {
      step = (step + 1) % LOADING_STEPS.length;
      els.loadingStep.textContent = LOADING_STEPS[step];
    }, LOADING_STEP_MS);

    const started = Date.now();
    els.elapsed.textContent = "0s";
    elapsedTimer = window.setInterval(() => {
      els.elapsed.textContent = `${Math.round((Date.now() - started) / 1000)}s`;
    }, 1000);
  }

  function stopLoading() {
    if (loadingTimer) window.clearInterval(loadingTimer);
    if (elapsedTimer) window.clearInterval(elapsedTimer);
    loadingTimer = null;
    elapsedTimer = null;
  }

  function showError(message) {
    scoreCard.reset({ note: "No score: that evaluation did not finish." });
    els.pageTitle.textContent = "Evaluate a prompt";
    els.pageSub.textContent =
      "Nothing was saved. Your prompt is still in the editor.";
    els.errorMessage.textContent = message;
    enterState("error");
  }

  function evaluatedWhen(data) {
    if (!data.created_at) return "evaluated just now";
    const when = new Date(`${String(data.created_at).replace(" ", "T")}Z`);
    if (Number.isNaN(when.getTime())) return "evaluated earlier";
    return `evaluated ${when.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    })}`;
  }

  function spendOneCredit() {
    creditsLeft = Math.max(0, creditsLeft - 1);
    const badge = document.getElementById("credit-balance");
    if (badge) badge.textContent = String(creditsLeft);
    updateCharCount();
  }

  function setMarker(container, text) {
    const marker = container.querySelector(".marker");
    if (marker) marker.textContent = text;
  }

  function showShareLink(url) {
    shareEls.link.value = url;
    shareEls.linkRow.hidden = false;
    shareEls.shareBtn.hidden = true;
    shareEls.unshareBtn.hidden = false;
  }

  function hideShareLink() {
    shareEls.linkRow.hidden = true;
    shareEls.shareBtn.hidden = false;
    shareEls.unshareBtn.hidden = true;
  }

  async function setShared(method) {
    if (typeof currentId !== "string" || !currentId) return;
    shareEls.error.hidden = true;

    try {
      const response = await fetch(`/api/evaluations/${currentId}/share`, {
        method,
      });
      if (!response.ok) throw new Error(String(response.status));
      const payload = await response.json();

      if (method === "POST") showShareLink(payload.url);
      else hideShareLink();
    } catch {
      shareEls.error.textContent = "That did not work. Please try again.";
      shareEls.error.hidden = false;
    }
  }

  function adoptUrl(publicId) {
    if (typeof publicId !== "string" || !publicId) return;
    window.history.replaceState(null, "", `/e/${publicId}`);
  }

  function renderResults(
    data,
    submittedPrompt,
    { adoptUrl: adopt = false } = {},
  ) {
    els.pageTitle.textContent = "Prompt evaluation";
    els.pageSub.textContent = `${formatCount(submittedPrompt.length)} characters · ${evaluatedWhen(data)}`;

    scoreCard.fill(data.overall);
    render.renderMetrics(els.metrics, data, levels);
    chart.renderChart(els.chart, els.chartLegend, data.dimensions);
    render.renderDimensionRows(els.dimensionRows, data.dimensions);
    render.renderStructuralRisks(
      els.structuralRisks,
      els.structuralSub,
      data.structural_risks,
    );
    render.renderFindings(
      els.strengths,
      els.strengthsCount,
      data.strengths,
      "strengths",
    );
    render.renderFindings(els.risks, els.risksCount, data.risks, "risks");
    render.renderNotes(els.notes, data.dimensions);
    render.renderFix(
      els.fixLabel,
      els.fixEdit,
      els.fixDiff,
      data.top_improvement,
    );
    els.toggleAllBtn.textContent = "Open all";

    els.analyzedPrompt.textContent = submittedPrompt;
    els.sourceCard.open = false;
    setMarker(els.sourceCard, "+");

    if (adopt) adoptUrl(data.public_id);
    if (shareEls.card && typeof data.public_id === "string" && data.public_id) {
      currentId = data.public_id;
      shareEls.json.href = `/api/evaluations/${data.public_id}.json`;
      shareEls.md.href = `/api/evaluations/${data.public_id}.md`;
      shareEls.reviseBtn.href = `/review?revise=${data.public_id}`;
      shareEls.deleteForm.action = `/e/${data.public_id}/delete`;
      hideShareLink();
    }
    if (!data.created_at) spendOneCredit();
    enterState("results");
  }

  function evaluationBody(prompt) {
    if (parentId !== null) return { prompt, parent_id: parentId };
    if (promptId !== null) return { prompt, prompt_id: promptId };
    return { prompt };
  }

  async function analyze(event) {
    event.preventDefault();
    const prompt = els.textarea.value.trim();
    if (!prompt) {
      updateCharCount();
      return;
    }

    enterState("loading");
    startLoading();

    try {
      const response = await fetch("/api/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(evaluationBody(prompt)),
      });

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        showError((payload && payload.error) || GENERIC_ERROR);
        return;
      }

      if (!payload) {
        showError(GENERIC_ERROR);
        return;
      }

      if (parentId !== null) {
        window.location.assign(`/e/${payload.public_id}`);
        return;
      }

      renderResults(payload, prompt, { adoptUrl: true });
    } catch {
      showError(OFFLINE_ERROR);
    } finally {
      stopLoading();
    }
  }

  function applyServerConfig(info) {
    if (Array.isArray(info.tierBands) && info.tierBands.length) {
      levels = info.tierBands;
      render.renderLevels(els.levelsList, levels);
    }
    if (Number.isFinite(info.maxPromptChars)) {
      maxChars = info.maxPromptChars;
      els.charLimit.textContent = formatCount(maxChars);
      updateCharCount();
    }
  }
  function start({ credits = 0, stored = null, parent = null } = {}) {
    creditsLeft = credits;
    parentId = parent;

    uploadUi.listen();
    nav.listen();
    render.renderScoredList(els.dimensionCards);
    render.renderLevels(els.levelsList, levels);

    els.form.addEventListener("submit", analyze);
    els.clearBtn.addEventListener("click", () => setPrompt(""));
    uploadEls.clear.addEventListener("click", () => setPrompt(""));
    els.sampleBtn.addEventListener("click", () => setPrompt(SAMPLE_PROMPT));
    els.errorBackBtn.addEventListener("click", () => enterState("input"));

    els.newBtn?.addEventListener("click", () => {
      setPrompt("");
      enterState("input");
      els.textarea.focus();
    });

    els.textarea.addEventListener("input", () => {
      updateCharCount();
      uploadUi.clearError();
      if (!uploadEls.chip.hidden) uploadUi.clearChip();
    });

    els.textarea.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        els.form.requestSubmit();
      }
    });

    els.toggleAllBtn.addEventListener("click", () => {
      const expand = els.toggleAllBtn.textContent === "Open all";
      els.notes.querySelectorAll("details").forEach((note) => {
        note.open = expand;
        setMarker(note, expand ? "-" : "+");
      });
      els.toggleAllBtn.textContent = expand ? "Close all" : "Open all";
    });

    els.sourceCard.addEventListener("toggle", () => {
      setMarker(els.sourceCard, els.sourceCard.open ? "-" : "+");
    });
    if (shareEls.card) {
      shareEls.shareBtn.addEventListener("click", () => setShared("POST"));
      shareEls.unshareBtn.addEventListener("click", () => setShared("DELETE"));
      shareEls.printBtn.addEventListener("click", () => window.print());
      shareEls.copyBtn.addEventListener("click", () => {
        shareEls.link.select();
        const copied = navigator.clipboard?.writeText(shareEls.link.value);
        if (!copied) {
          shareEls.copyBtn.textContent = "Copy it by hand";
          return;
        }
        copied.catch(() => {
          shareEls.copyBtn.textContent = "Copy it by hand";
        });
      });
    }

    updateCharCount();

    if (stored) renderResults(stored, stored.prompt);
    else enterState("input");
  }

  function setPromptId(id) {
    promptId = id;
    if (id !== null) parentId = null;
  }

  function setParentId(id) {
    parentId = id;
  }

  return {
    maxChars: () => maxChars,
    start,
    analyze,
    renderResults,
    updateCharCount,
    applyServerConfig,
    evaluationBody,
    setPrompt,
    showError,
    setPromptId,
    setParentId,
  };
}
