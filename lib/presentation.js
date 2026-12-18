export function scorePill(grade) {
  if (grade === "A" || grade === "B") return "pill-green";
  if (grade === "C") return "pill-amber";
  return "";
}

export function investigationPill(category) {
  if (category === "flagged" || category === "legal") return "pill-red";
  if (category === "reported") return "pill-amber";
  if (category === "support") return "pill-green";
  return "";
}

export function gradeFamily(grade) {
  if (grade === "A" || grade === "B") return "fam-green";
  if (grade === "C") return "fam-amber";
  return "fam-coral";
}

export const VIEW_HELPERS = Object.freeze({
  scorePill,
  investigationPill,
  gradeFamily,
});
