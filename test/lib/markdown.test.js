import test from "node:test";
import assert from "node:assert/strict";
import { toMarkdown } from "../../lib/markdown.js";
import { makeStoredRecord } from "../helpers/fixtures.js";

function record(overrides = {}) {
  return {
    id: 7,
    created_at: "2026-09-07 12:00:00",
    prompt: "You are a helpful agent.",
    ...makeStoredRecord(),
    ...overrides,
  };
}

test("the document leads with the score and the grade", () => {
  const md = toMarkdown(record());
  const firstLines = md.split("\n").slice(0, 6).join("\n");

  assert.match(firstLines, /^# /m, "a heading");
  assert.match(firstLines, /8\.4/);
  assert.match(firstLines, /\bB\b/);
});

test("every dimension appears with its score", () => {
  const md = toMarkdown(record());

  for (const dimension of record().dimensions) {
    assert.ok(md.includes(dimension.name), `${dimension.name} is missing`);
  }
});

test("the prompt is included in a fenced block", () => {
  const md = toMarkdown(record({ prompt: "line one\nline two" }));

  assert.match(
    md,
    /```\nline one\nline two\n```/,
    "so newlines survive the round trip",
  );
});

test("a prompt containing a fence does not break out of its block", () => {
  const prompt = "before\n```\nafter";
  const md = toMarkdown(record({ prompt }));

  const block = md.slice(md.indexOf("## The prompt"));
  const marker = block.match(/^(`{3,})$/m)[1];

  assert.ok(marker.length > 3, `expected a longer fence, got ${marker.length}`);
  assert.ok(
    block.includes(`${marker}\n${prompt}\n${marker}`),
    "the prompt, fence and all, sits inside one block",
  );
});

test("the output is a string of plain text", () => {
  const md = toMarkdown(record({ prompt: "<script>alert(1)</script>" }));

  assert.equal(typeof md, "string");
  assert.ok(md.endsWith("\n"), "a document ends with a newline");
});

test("a record with no findings still produces a document", () => {
  const md = toMarkdown(
    record({ risks: [], strengths: [], structural_risks: [] }),
  );

  assert.match(md, /# /);
  assert.match(
    md,
    /_None recorded\._/,
    "sections with nothing in them say so rather than vanishing",
  );
});
