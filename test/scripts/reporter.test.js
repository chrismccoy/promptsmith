import test from "node:test";
import assert from "node:assert/strict";
import minimal from "../../scripts/reporter.js";

async function report(events) {
  async function* source() {
    yield* events;
  }
  let out = "";
  for await (const chunk of minimal(source())) out += chunk;
  return out;
}

test("suites are not counted as tests, and skips are not passes", async () => {
  const out = await report([
    { type: "test:pass", data: { name: "a", details: { type: "test" } } },
    {
      type: "test:pass",
      data: { name: "b", skip: true, details: { type: "test" } },
    },
    { type: "test:pass", data: { name: "group", details: { type: "suite" } } },
  ]);
  assert.match(out, /^count: 2 pass: 1 fail: 0 skip: 1$/m);
});

test("each failure is listed with its message", async () => {
  const out = await report([
    {
      type: "test:fail",
      data: {
        name: "broken",
        details: { type: "test", error: { cause: new Error("nope") } },
      },
    },
  ]);
  assert.match(out, /fail: 1/);
  assert.match(out, /FAIL broken: nope/);
});
