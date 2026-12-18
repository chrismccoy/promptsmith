import test from "node:test";
import assert from "node:assert/strict";
import { afterListening } from "../../bin/serve.js";

function fakeContext(overrides = {}) {
  const lines = { log: [], warn: [] };
  let ran = 0;
  return {
    lines,
    ranCount: () => ran,
    logger: {
      log: (message) => lines.log.push(message),
      warn: (message) => lines.warn.push(message),
      error: () => {},
    },
    config: { env: "test", openai: { apiKey: "sk-present" }, ...overrides },
    submissionService: {
      run: () => {
        ran += 1;
      },
    },
  };
}

test("the address reported is the one actually bound", () => {
  const context = fakeContext();

  afterListening(context, { host: "127.0.0.1", port: 3000 });

  assert.match(context.lines.log[0], /http:\/\/127\.0\.0\.1:3000/);
  assert.match(context.lines.log[0], /\(test\)/, "and which deployment it is");
});

test("binding beyond loopback warns that the sign-in page is now reachable", () => {
  const context = fakeContext();

  afterListening(context, { host: "0.0.0.0", port: 3000 });

  assert.equal(context.lines.warn.length, 1);
  assert.match(context.lines.warn[0], /reachable from the network/);
});

test("loopback earns no such warning", () => {
  for (const host of ["127.0.0.1", "localhost"]) {
    const context = fakeContext();

    afterListening(context, { host, port: 3000 });

    assert.deepEqual(context.lines.warn, [], `${host} is not the network`);
  }
});

test("the submission queue is kicked once the socket is up", () => {
  const context = fakeContext();

  afterListening(context, { host: "127.0.0.1", port: 3000 });

  assert.equal(context.ranCount(), 1);
});

test("a deployment with no API key is told before anybody submits", () => {
  const context = fakeContext({ openai: { apiKey: "" } });

  afterListening(context, { host: "127.0.0.1", port: 3000 });

  assert.equal(context.lines.warn.length, 1);
  assert.match(context.lines.warn[0], /OPENAI_API_KEY/);
});

test("a key that is present is not remarked on", () => {
  const context = fakeContext();

  afterListening(context, { host: "127.0.0.1", port: 3000 });

  assert.deepEqual(context.lines.warn, []);
});
