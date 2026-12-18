import { NOT_APPLICABLE } from "./constants.js";

function weakestDimension(dimensions) {
  const scored = (dimensions || []).filter(
    (d) => d && d.level !== NOT_APPLICABLE,
  );
  if (!scored.length) return null;
  return scored.reduce((low, d) => (d.score < low.score ? d : low));
}

export { weakestDimension };
