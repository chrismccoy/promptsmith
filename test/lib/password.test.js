import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../../lib/password.js";

test("a hash verifies against the password that made it", async () => {
  const stored = await hashPassword("correct horse battery staple");
  assert.equal(
    await verifyPassword("correct horse battery staple", stored),
    true,
  );
});

test("a wrong password does not verify", async () => {
  const stored = await hashPassword("correct horse battery staple");
  assert.equal(
    await verifyPassword("Correct horse battery staple", stored),
    false,
  );
  assert.equal(await verifyPassword("", stored), false);
});

test("the same password hashes differently every time", async () => {
  const a = await hashPassword("same input");
  const b = await hashPassword("same input");
  assert.notEqual(
    a,
    b,
    "a per-password salt must make the stored value unique",
  );
  assert.equal(await verifyPassword("same input", a), true);
  assert.equal(await verifyPassword("same input", b), true);
});

test("the stored form is salt and key, both hex", async () => {
  const [salt, key] = (await hashPassword("x")).split(":");
  assert.match(salt, /^[0-9a-f]{32}$/, "16-byte salt");
  assert.match(key, /^[0-9a-f]{128}$/, "64-byte key");
});

test("a malformed stored value fails rather than throwing", async () => {
  for (const bad of ["", "nonsense", "onlyonepart", ":", "zz:zz"]) {
    assert.equal(
      await verifyPassword("x", bad),
      false,
      `"${bad}" should not verify`,
    );
  }
  for (const bad of [null, undefined, 42, {}]) {
    assert.equal(
      await verifyPassword("x", bad),
      false,
      `${bad} should not verify`,
    );
  }
});
