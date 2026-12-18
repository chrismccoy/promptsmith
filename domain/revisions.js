import { NOT_APPLICABLE_LEVEL } from "./taxonomy.js";

function toOneDecimal(value) {
  return Math.round(value * 10) / 10;
}

function directionOf(delta) {
  if (delta > 0) return "better";
  if (delta < 0) return "worse";
  return "same";
}

function scoreOf(dimension) {
  if (!dimension || dimension.level === NOT_APPLICABLE_LEVEL) return null;
  return dimension.score;
}

export function compareEvaluations(current, parent) {
  const parentByKey = new Map((parent.dimensions ?? []).map((d) => [d.key, d]));
  const overallDelta = toOneDecimal(
    current.overall.score - parent.overall.score,
  );

  return {
    overall: {
      from: parent.overall.score,
      to: current.overall.score,
      delta: overallDelta,
      direction: directionOf(overallDelta),
    },
    dimensions: (current.dimensions ?? []).map((dimension) => {
      const to = scoreOf(dimension);
      const from = scoreOf(parentByKey.get(dimension.key));
      const shared = { key: dimension.key, name: dimension.name, from, to };

      if (from === null && to === null)
        return { ...shared, delta: null, movement: "never-scored" };
      if (from === null)
        return { ...shared, delta: null, movement: "now-scored" };
      if (to === null)
        return { ...shared, delta: null, movement: "no-longer-scored" };

      const delta = toOneDecimal(to - from);
      return { ...shared, delta, movement: directionOf(delta) };
    }),
  };
}
