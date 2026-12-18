import { DISPLAY_LOCALE, formatCount } from "./format.js";

const NOT_APPLICABLE = "N/A";

const TIER_CLASS = {
  Expert: "fam-green",
  Advanced: "fam-purple",
  Intermediate: "fam-amber",
  Novice: "fam-coral",
  [NOT_APPLICABLE]: "fam-brown",
};

const TIER_ORDER = ["Novice", "Intermediate", "Advanced", "Expert"];

const PALETTE_TOKENS = {
  Expert: {
    face: ["green", "#44BC5E"],
    edge: ["green-edge", "#2C8B41"],
    tintedge: ["green-tintedge", "#AEE2BA"],
  },
  Advanced: {
    face: ["purple", "#8B5CF6"],
    edge: ["purple-edge", "#6437CE"],
    tintedge: ["purple-tintedge", "#C7B0F7"],
  },
  Intermediate: {
    face: ["amber", "#F7BA3F"],
    edge: ["amber-edge", "#D08F13"],
    tintedge: ["amber-tintedge", "#F3D394"],
  },
  Novice: {
    face: ["coral", "#EF6B5C"],
    edge: ["coral-edge", "#C6412F"],
    tintedge: ["coral-tintedge", "#F5C3BB"],
  },
  [NOT_APPLICABLE]: {
    face: ["brown-tintedge", "#E5D2AE"],
    edge: ["brown", "#7C4A22"],
    tintedge: ["brown-tintedge", "#E5D2AE"],
  },
};

const CHART_INK_TOKENS = {
  grid: ["line", "#EFE7D9"],
  axis: ["muted", "#9B9184"],
  label: ["ink2", "#5B5249"],
  gaugeEmpty: ["welledge", "#E5DBC8"],
};

function resolveTokenMap(tokens, readToken) {
  return Object.fromEntries(
    Object.entries(tokens).map(([key, [name, fallback]]) => [
      key,
      readToken(name) || fallback,
    ]),
  );
}

function resolvePalette(palette, readToken) {
  return Object.fromEntries(
    Object.entries(palette).map(([tier, tokens]) => [
      tier,
      resolveTokenMap(tokens, readToken),
    ]),
  );
}

const ICONS = {
  lines: "M4 5h16v2.4H4V5Zm0 5.8h11v2.4H4v-2.4ZM4 16.6h16V19H4v-2.4Z",
  bars: "M4 12.6h4.2V20H4v-7.4ZM9.9 4h4.2v16H9.9V4Zm5.9 5.4H20V20h-4.2V9.4Z",
  ladder:
    "M4 18.4h16V21H4v-2.6Zm2.4-4.2h11.2v2.6H6.4v-2.6Zm2.4-4.2h6.4v2.6H8.8V10Zm2.4-4.2h1.6v2.6h-1.6V5.8Z",
  document:
    "M6 3h9l4 4v14H6V3Zm8 1.6V8h3.4L14 4.6ZM8.4 11h7.2v1.8H8.4V11Zm0 3.6h5.2v1.8H8.4v-1.8Z",
  rows: "M4 5.4h16v2.3H4V5.4Zm0 5.5h16v2.3H4v-2.3Zm0 5.5h10.6v2.3H4v-2.3Z",
  warning:
    "M12 3.4 22 20H2L12 3.4Zm-1.2 5.4v5.4h2.4V8.8h-2.4Zm0 6.8v2.3h2.4v-2.3h-2.4Z",
  sparkles:
    "M9.6 3.4 11 7.9l4.5 1.4-4.5 1.4-1.4 4.5-1.4-4.5L3.7 9.3l4.5-1.4 1.4-4.5Zm7 8.4 1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z",
  bulb: "M12 2.6a7 7 0 0 0-4 12.8V18h8v-2.6a7 7 0 0 0-4-12.8ZM9 19.4h6V21H9v-1.6Z",
  star: "M12 2.6l2.7 6.1 6.6.6-5 4.4 1.5 6.5L12 16.8 6.2 20.2l1.5-6.5-5-4.4 6.6-.6L12 2.6Z",
  lock: "M17 10.4V8.2a5 5 0 0 0-10 0v2.2H5.4V21h13.2V10.4H17ZM9.3 8.2a2.7 2.7 0 0 1 5.4 0v2.2H9.3V8.2Z",
};

const DIMENSIONS = [
  [
    "structure",
    "Structure",
    "Structure",
    "Named sections, one job each, instead of one flat block.",
  ],
  [
    "constraints",
    "Constraints",
    "Constraints",
    "Hard rules stated once, where they apply.",
  ],
  [
    "input_handling",
    "Input",
    "Input handling",
    "Untrusted input marked off and declared inert.",
  ],
  [
    "output_contract",
    "Output",
    "Output contract",
    "A named shape, with a defined answer for the empty case.",
  ],
  [
    "scale_coherence",
    "Scale",
    "Scale coherence",
    "One scale, anchored - not a score and a tier that disagree.",
  ],
  [
    "examples_verification",
    "Examples",
    "Examples",
    "Worked examples that exercise more than the happy path.",
  ],
  [
    "failure_modes",
    "Failure",
    "Failure modes",
    "What happens when validation fails, and a bound on retries.",
  ],
  [
    "efficiency",
    "Efficiency",
    "Efficiency",
    "Every line pulling weight for the length it costs.",
  ],
].map(([key, short, title, blurb]) => ({ key, short, title, blurb }));

const SHORT_NAMES = Object.fromEntries(DIMENSIONS.map((d) => [d.key, d.short]));

const LEVEL_BLURBS = {
  Novice: "A direct instruction. No role, no sections, no stated output shape.",
  Intermediate:
    "Role framing, examples, or a basic output rule. Edge cases are assumed.",
  Advanced:
    "Sections, a specified output shape, and some edge cases handled outright.",
  Expert:
    "All of the above, plus inert input, stated precedence, defined failures, bounded retries.",
};

const DEFAULT_TIER_BANDS = [
  { tier: "Novice", label: "1-3" },
  { tier: "Intermediate", label: "4-6" },
  { tier: "Advanced", label: "7-8" },
  { tier: "Expert", label: "9-10" },
];

const NO_SCORE_GLYPH = "-";

function formatScore(score) {
  return score.toFixed(1);
}

const STRUCTURAL_RISK_LABEL = {
  injection: "Injection · not followed",
  contradiction: "Contradiction",
  unreachable_logic: "Unreachable logic",
};

const LOADING_STEPS = [
  "Reading structure and sections",
  "Checking constraint design",
  "Probing input handling and injection resistance",
  "Auditing the output contract",
  "Scoring failure modes and efficiency",
  "Writing up the review",
];

const SAMPLE_PROMPT = [
  "You are a support triage assistant for an e-commerce store.",
  "",
  "Read the customer message and decide whether it is a refund request,",
  "a shipping question, or something else. Reply with a short answer and",
  "be friendly. If you are not sure, ask a clarifying question.",
].join("\n");

const NAV_INPUT = [
  ["intake", "Your prompt", "lines"],
  ["measured", "What gets scored", "bars"],
  ["levels", "How levels work", "ladder"],
  ["returns", "What comes back", "document"],
];

const NAV_RESULTS = [
  ["dimensions", "Dimension scores", "bars"],
  ["per-dimension", "What it earned", "rows"],
  ["structural", "Structural risks", "warning"],
  ["findings", "Holds up / breaks", "sparkles"],
  ["notes-card", "Notes", "document"],
  ["fix", "Fix first", "bulb"],
];

const STORED_ONLY_FIELDS = ["created_at", "prompt"];

const RESPONSE_FIELDS = [
  "public_id",
  "overall",
  "dimensions",
  "strengths",
  "risks",
  "top_improvement",
  "structural_risks",
];

export {
  formatScore,
  formatCount,
  DISPLAY_LOCALE,
  NO_SCORE_GLYPH,
  RESPONSE_FIELDS,
  STORED_ONLY_FIELDS,
  TIER_CLASS,
  TIER_ORDER,
  NOT_APPLICABLE,
  PALETTE_TOKENS,
  CHART_INK_TOKENS,
  resolveTokenMap,
  resolvePalette,
  ICONS,
  DIMENSIONS,
  SHORT_NAMES,
  LEVEL_BLURBS,
  DEFAULT_TIER_BANDS,
  STRUCTURAL_RISK_LABEL,
  LOADING_STEPS,
  SAMPLE_PROMPT,
  NAV_INPUT,
  NAV_RESULTS,
};
