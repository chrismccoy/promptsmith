import { formatCount } from "../lib/format.js";

export function tooLong(text, maxChars) {
  if (text.length <= maxChars) return null;
  return `That prompt is too long. Please keep it under ${formatCount(maxChars)} characters.`;
}
