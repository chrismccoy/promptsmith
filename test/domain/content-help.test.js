import test from "node:test";
import assert from "node:assert/strict";
import { QUESTIONS, HELP_TOPICS } from "../../domain/content/defaults.js";

test("every entry has a unique id, so a link can point at one", () => {
  for (const [name, list] of [
    ["questions", QUESTIONS],
    ["help", HELP_TOPICS],
  ]) {
    const ids = list.map((entry) => entry.id);
    assert.equal(new Set(ids).size, ids.length, `${name} repeats an id`);
    assert.ok(
      ids.every((id) => /^[a-z0-9-]+$/.test(id)),
      `${name} has an id that is not url-safe`,
    );
  }
});

test("no question is asked twice", () => {
  const asked = QUESTIONS.map((entry) =>
    entry.question.toLowerCase().replace(/\W+/g, " ").trim(),
  );
  assert.equal(new Set(asked).size, asked.length);
});

test("every entry actually answers something", () => {
  for (const entry of QUESTIONS) {
    assert.ok(entry.question.endsWith("?"), `${entry.id} is not a question`);
    assert.ok(entry.answer.length > 40, `${entry.id} answers in too few words`);
  }
  for (const topic of HELP_TOPICS) {
    assert.ok(topic.title.length > 0 && topic.body.length > 40, topic.id);
  }
});

test("the content is frozen, because it is read everywhere and written nowhere", () => {
  assert.throws(() => {
    QUESTIONS.push({});
  }, TypeError);
  assert.throws(() => {
    HELP_TOPICS[0].title = "changed";
  }, TypeError);
});
