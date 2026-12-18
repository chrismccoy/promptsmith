import { TIER_BANDS } from "./taxonomy.js";

export function clientConfig(limits) {
  return {
    maxPromptChars: limits.maxPromptChars,
    minPromptChars: limits.minPromptChars,
    tierBands: TIER_BANDS.map(({ tier, label, min, max }) => ({
      tier,
      label,
      min,
      max,
    })),
  };
}
