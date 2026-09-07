function mustGet(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`the page markup is missing #${id}`);
  return node;
}

function maybeGet(id) {
  return document.getElementById(id);
}


export const els = {
  input: mustGet('input-state'),
  loading: mustGet('loading-state'),
  error: mustGet('error-state'),
  results: mustGet('results-state'),

  pageTitle: mustGet('page-title'),
  pageSub: mustGet('page-sub'),
  newBtn: maybeGet('new-evaluation-btn'),
  nav: maybeGet('nav'),

  form: mustGet('analyze-form'),
  textarea: mustGet('prompt-input'),
  charCount: mustGet('char-count'),
  charLimit: mustGet('char-limit'),
  analyzeBtn: mustGet('analyze-btn'),
  sampleBtn: mustGet('sample-btn'),
  clearBtn: mustGet('clear-btn'),

  dimensionCards: mustGet('dimension-cards'),
  levelsList: mustGet('levels-list'),

  loadingStep: mustGet('loading-step'),
  elapsed: mustGet('elapsed'),

  errorMessage: mustGet('error-message'),
  errorBackBtn: mustGet('error-back-btn'),

  metrics: mustGet('metrics'),
  chart: mustGet('chart'),
  chartLegend: mustGet('chart-legend'),
  dimensionRows: mustGet('dimension-rows'),
  structuralSub: mustGet('structural-sub'),
  structuralRisks: mustGet('structural-risks'),
  strengths: mustGet('strengths-list'),
  strengthsCount: mustGet('strengths-count'),
  risks: mustGet('risks-list'),
  risksCount: mustGet('risks-count'),
  notes: mustGet('notes-list'),
  toggleAllBtn: mustGet('toggle-all-btn'),
  fixLabel: mustGet('fix-label'),
  fixEdit: mustGet('fix-edit'),
  fixDiff: mustGet('fix-diff'),
  analyzedPrompt: mustGet('analyzed-prompt'),
  sourceCard: mustGet('source-card'),
  footnote: maybeGet('footnote'),
};


export const scoreCardEls = {
  card: mustGet('score-card'),
  figure: mustGet('score-figure'),
  word: mustGet('score-word'),
  note: mustGet('score-note'),
  gauge: mustGet('gauge'),
  arcs: mustGet('gauge-arcs'),
  needle: mustGet('gauge-needle'),
  needleRotate: mustGet('gauge-needle-rotate'),
};


export const uploadEls = {
  button: mustGet('upload-btn'),
  input: mustGet('file-input'),
  chip: mustGet('file-chip'),
  name: mustGet('file-name'),
  size: mustGet('file-size'),
  clear: mustGet('file-clear'),
  error: mustGet('upload-error'),
  dropZone: mustGet('intake'),
};


export const shareEls = {
  card: document.getElementById('share-card'),
  shareBtn: document.getElementById('share-btn'),
  unshareBtn: document.getElementById('unshare-btn'),
  linkRow: document.getElementById('share-link-row'),
  link: document.getElementById('share-link'),
  copyBtn: document.getElementById('copy-link-btn'),
  error: document.getElementById('share-error'),
  json: document.getElementById('download-json'),
  md: document.getElementById('download-md'),
  reviseBtn: document.getElementById('revise-btn'),
  printBtn: document.getElementById('print-btn'),
  deleteForm: document.getElementById('delete-form'),
};
