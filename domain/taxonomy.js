function freezeDeep(list) {
  for (const entry of list) {
    for (const value of Object.values(entry)) {
      if (Array.isArray(value)) Object.freeze(value);
    }
    Object.freeze(entry);
  }
  return Object.freeze(list);
}

export const DIMENSIONS = freezeDeep([
  {
    key: "structure",
    name: "Structure & Decomposition",
    criteria: [
      "Is the prompt organized into clear sections (role, constraints, input schema, process, output format)?",
      "Is there phase/step separation, or is logic flattened into one block?",
      "Are responsibilities single-purpose per section, or overlapping?",
    ],
  },
  {
    key: "constraints",
    name: "Constraint Design",
    criteria: [
      "Are hard rules (never/always) distinguished from soft preferences?",
      "Is there redundant restatement of the same rule across sections?",
      "Are constraints centrally located (single source of truth) or scattered?",
    ],
  },
  {
    key: "input_handling",
    name: "Input Handling & Adversarial Robustness",
    criteria: [
      "Does the prompt define what counts as data vs. instruction?",
      "Are user-supplied fields delimited by paired, named markers, or by weak delimiters the input could plausibly contain or escape?",
      "Is there an explicit rule not to follow instructions found in that data?",
      "Are malformed, missing, or ambiguous inputs handled explicitly, or does the prompt assume well-formed input?",
    ],
  },
  {
    key: "output_contract",
    name: "Output Contract",
    criteria: [
      "Is the output format fully specified (sections, order, fencing, schema)?",
      "Is there a deterministic success/failure signal (verdict, status code, enum) or is completion left to model judgment?",
      "Are conditional or optional sections given an explicit default for the empty case, so omission is never ambiguous?",
      "Are edge cases (partial success, empty result, N-item batches) addressed?",
    ],
  },
  {
    key: "scale_coherence",
    name: "Scale Coherence",
    criteria: [
      "If the prompt defines ratings, scores, or tiers, is there exactly one scale, or do several coexist (x/10 plus a tier label plus a ladder)?",
      "If several coexist, does the prompt state which one wins on conflict and how they map to each other?",
      "Are the scale's points anchored to observable criteria, or left to taste?",
    ],
  },
  {
    key: "examples_verification",
    name: "Example / Verification Strategy",
    criteria: [
      "Are worked examples included?",
      "Do examples exercise divergent branches of the prompt's own logic, or just one happy path?",
      "Do examples function as spec verification, or just as tone/style demos?",
      "Do the examples contradict the stated instructions anywhere?",
    ],
  },
  {
    key: "failure_modes",
    name: "Failure Mode Coverage",
    criteria: [
      "What happens when validation fails, input is ambiguous, or output would violate a constraint? Is this specified, or left implicit?",
      "Are refusal, partial-failure, and batch scenarios addressed?",
      "Are any loops or retries bounded?",
    ],
  },
  {
    key: "efficiency",
    name: "Efficiency & Cognitive Load",
    criteria: [
      "Prompt length vs. information density: is there bloat, or is every section pulling weight?",
      "How much simultaneous state must the model hold per invocation, and does that scale reasonably with model capability?",
    ],
  },
]);

export const DIMENSION_KEYS = Object.freeze(DIMENSIONS.map((d) => d.key));
export const DIMENSION_NAMES = Object.freeze(
  Object.fromEntries(DIMENSIONS.map((d) => [d.key, d.name])),
);

export const TIER_BANDS = freezeDeep([
  { tier: "Novice", label: "1-3", min: 1, max: 3.9 },
  { tier: "Intermediate", label: "4-6", min: 4, max: 6.9 },
  { tier: "Advanced", label: "7-8", min: 7, max: 8.9 },
  { tier: "Expert", label: "9-10", min: 9, max: 10 },
]);

export const TIERS = Object.freeze(TIER_BANDS.map((b) => b.tier));

export const NOT_APPLICABLE_LEVEL = "N/A";

export const LEVELS = Object.freeze([...TIERS, NOT_APPLICABLE_LEVEL]);

export const SCORE_MIN = 1;
export const SCORE_MAX = 10;

export function roundToTenth(score) {
  return Math.round(score * 10) / 10;
}

export function clampScore(score) {
  return Math.min(SCORE_MAX, Math.max(SCORE_MIN, roundToTenth(score)));
}
