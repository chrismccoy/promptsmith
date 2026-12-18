import test from "node:test";
import assert from "node:assert/strict";
import { bodyErrors } from "../../routes/body-errors.js";

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("a body past the limit is refused in words about the prompt", () => {
  const res = fakeRes();

  bodyErrors()({ type: "entity.too.large" }, {}, res, () => {
    throw new Error("it should have answered");
  });

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /too large/i);
});

test("a body that is not JSON says so, rather than failing as a server fault", () => {
  const res = fakeRes();
  const broken = new SyntaxError("Unexpected token");
  broken.body = "{oh no";

  bodyErrors()(broken, {}, res, () => {
    throw new Error("it should have answered");
  });

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /valid JSON/i);
});

test("anything else is somebody else's error", () => {
  const res = fakeRes();
  const other = new Error("a database is on fire");
  let passed = null;

  bodyErrors()(other, {}, res, (err) => {
    passed = err;
  });

  assert.equal(
    passed,
    other,
    "this handler answers for one parser, not for everything",
  );
  assert.equal(res.statusCode, null, "and it sent nothing");
});

test("a SyntaxError from somewhere else is not mistaken for a bad body", () => {
  const res = fakeRes();
  const elsewhere = new SyntaxError("unrelated");
  let passed = null;

  bodyErrors()(elsewhere, {}, res, (err) => {
    passed = err;
  });

  assert.equal(passed, elsewhere);
});
