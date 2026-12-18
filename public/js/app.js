import * as render from "./render.js";
import { DEFAULT_TIER_BANDS } from "./constants.js";
import { createChartFromDocument } from "./chart.js";
import { createNav } from "./nav.js";
import { createScoreCard } from "./score-card.js";
import { createUploadUi } from "./upload-ui.js";
import { createEditor } from "./editor.js";
import { els, scoreCardEls, uploadEls, shareEls } from "./elements.js";

function island(id) {
  const node = document.getElementById(id);
  if (!node) return null;
  try {
    return JSON.parse(node.textContent);
  } catch {
    return null;
  }
}

const chart = createChartFromDocument();

const editor = createEditor({
  els,
  shareEls,
  uploadEls,
  chart,
  nav: createNav(els.nav),
  scoreCard: createScoreCard(scoreCardEls, chart),
  uploadUi: createUploadUi({
    els: uploadEls,
    getMaxChars: () => editor.maxChars(),
    onLoaded: (text) => {
      els.textarea.value = text;
      editor.updateCharCount();
      els.textarea.focus();
    },
  }),
  render,
  tierBands: DEFAULT_TIER_BANDS,
});

editor.start({
  credits:
    Number(document.getElementById("credit-balance")?.textContent.trim()) || 0,
  stored: island("evaluation"),
  parent: island("revising")?.publicId ?? null,
});

const savedSelect = document.getElementById("saved-prompts");

savedSelect?.addEventListener("change", async () => {
  const chosen = savedSelect.value;
  if (!chosen) return;

  try {
    const response = await fetch(`/api/prompts/${encodeURIComponent(chosen)}`);
    if (!response.ok) {
      editor.showError(
        "That saved prompt could not be loaded. Please try again.",
      );
      return;
    }

    const entry = await response.json();
    editor.setPrompt(entry.body);
    editor.setPromptId(chosen);
  } catch {
    editor.showError(
      "That saved prompt could not be loaded. Check your connection and try again.",
    );
  }
});

fetch("/api/config")
  .then((response) => (response.ok ? response.json() : null))
  .then((info) => {
    if (info) editor.applyServerConfig(info);
  })
  .catch(() => {});
