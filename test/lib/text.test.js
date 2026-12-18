import test from "node:test";
import assert from "node:assert/strict";
import {
  unescapeLiteralNewlines,
  stripWrappingQuotes,
  tidyText,
  tidySnippet,
  MAX_TEXT_CHARS,
} from "../../lib/text.js";

test("literal escape sequences become the characters they stand for", () => {
  assert.equal(unescapeLiteralNewlines("a\\nb"), "a\nb");
  assert.equal(unescapeLiteralNewlines("a\\r\\nb"), "a\nb");
  assert.equal(unescapeLiteralNewlines("a\\tb"), "a\tb");
});

test("escaped quotes are repaired only alongside an escaped break or tab", () => {
  assert.equal(unescapeLiteralNewlines('say \\"hi\\"'), 'say \\"hi\\"');
  assert.equal(
    unescapeLiteralNewlines('say \\"hi\\"\\nagain'),
    'say "hi"\nagain',
  );
});

test("a value that already has real line breaks is left alone", () => {
  const prose = "Real break:\nnever write \\n as two characters.";
  assert.equal(unescapeLiteralNewlines(prose), prose);
});

test("a value with no escapes at all is returned unchanged", () => {
  assert.equal(unescapeLiteralNewlines("plain text"), "plain text");
});

test("quotation marks wrapping a whole value are dropped", () => {
  assert.equal(
    stripWrappingQuotes('"If validation fails, try again."'),
    "If validation fails, try again.",
  );
  assert.equal(stripWrappingQuotes('  "spaced"  '), "spaced");
});

test("inner quotation marks survive", () => {
  const snippet = 'Return {"error":"unparseable"} and stop.';
  assert.equal(stripWrappingQuotes(snippet), snippet);
  assert.equal(stripWrappingQuotes('"a" and "b"'), '"a" and "b"');
});

test("a lone quotation mark is not treated as a wrapper", () => {
  assert.equal(stripWrappingQuotes('"'), '"');
  assert.equal(stripWrappingQuotes(""), "");
});

test("tidyText repairs, trims and caps", () => {
  assert.equal(tidyText("  hello\\nworld  "), "hello\nworld");
  assert.equal(tidyText("   "), "");
  assert.equal(
    tidyText("x".repeat(MAX_TEXT_CHARS + 500)).length,
    MAX_TEXT_CHARS,
  );
});

test("tidySnippet tidies and then unwraps", () => {
  assert.equal(tidySnippet('  "try again."  '), "try again.");
  assert.equal(tidySnippet('"line one.\\nline two."'), "line one.\nline two.");
  assert.equal(tidySnippet(""), "");
});
