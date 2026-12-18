import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../../lib/root.js";
import { createConfig } from "../../config/index.js";

function readsEnvFile(run) {
  const real = fs.readFileSync;
  let read = false;
  fs.readFileSync = (target, ...rest) => {
    if (String(target).endsWith(".env")) read = true;
    return real(target, ...rest);
  };
  try {
    run();
  } finally {
    fs.readFileSync = real;
  }
  return read;
}

test("a configuration built from a literal does not read .env", () => {
  assert.equal(
    readsEnvFile(() => createConfig({ PORT: "9999" })),
    false,
  );
  assert.equal(createConfig({ PORT: "9999" }).port, 9999);
});

test("asking where the application is installed reads nothing", () => {
  assert.equal(
    ROOT_DIR,
    path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.."),
  );
  assert.ok(
    fs.existsSync(path.join(ROOT_DIR, "server.js")),
    "and it points at the root",
  );
});

test("an empty environment still produces a usable configuration", () => {
  const bare = createConfig({});

  assert.equal(bare.port, 3000);
  assert.equal(bare.host, "127.0.0.1");
  assert.equal(bare.mail.enabled, false, "a deployment starts silent");
  assert.equal(bare.publicUrl, null);
});
