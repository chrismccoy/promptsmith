export const MAX_TEXT_CHARS = 1200;

export function unescapeLiteralNewlines(text) {
  if (text.includes('\n') || text.includes('\r')) return text;
  if (!/\\[nrt]/.test(text)) return text;
  return text
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"');
}

export function stripWrappingQuotes(text) {
  const trimmed = text.trim();
  if (trimmed.length > 1 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    if (!inner.includes('"')) return inner;
  }
  return text;
}

export function tidyText(text) {
  return unescapeLiteralNewlines(text).trim().slice(0, MAX_TEXT_CHARS);
}

export function tidySnippet(text) {
  return stripWrappingQuotes(tidyText(text));
}
