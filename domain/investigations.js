export const INVESTIGATION_CATEGORIES = Object.freeze([
  "reported",
  "flagged",
  "support",
  "legal",
]);

export const DEFAULT_HOURS = 24;

export const MAX_HOURS = 24 * 7;

export function validateInvestigation(body, { subjectId, openerId }) {
  if (Number(subjectId) === Number(openerId)) {
    return {
      ok: false,
      error: "You cannot open an investigation into your own account.",
    };
  }

  const category = String(body?.category ?? "");
  if (!INVESTIGATION_CATEGORIES.includes(category)) {
    return {
      ok: false,
      error: `Choose a reason: ${INVESTIGATION_CATEGORIES.join(", ")}.`,
    };
  }

  const note = String(body?.note ?? "").trim();
  if (!note) {
    return {
      ok: false,
      error: "Say why, for the record. The account never sees this note.",
    };
  }

  const hours = Number(body?.hours ?? DEFAULT_HOURS);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > MAX_HOURS) {
    return {
      ok: false,
      error: `A window must be between 1 and ${MAX_HOURS} hours.`,
    };
  }

  return { ok: true, value: { category, note, hours } };
}
