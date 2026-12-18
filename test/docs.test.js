import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../lib/root.js";

function testFiles(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) testFiles(full, found);
    else if (entry.name.endsWith(".test.js")) found.push(full);
  }
  return found;
}

function declaredTests() {
  return testFiles(path.join(ROOT_DIR, "test"))
    .map(
      (file) =>
        fs
          .readFileSync(file, "utf8")
          .split("\n")
          .filter((line) => line.startsWith("test(")).length,
    )
    .reduce((total, count) => total + count, 0);
}

function claimedIn(file, pattern) {
  const found = pattern.exec(
    fs.readFileSync(path.join(ROOT_DIR, file), "utf8"),
  );
  assert.ok(
    found,
    `${file} no longer states a test count in the expected form`,
  );
  return Number(found[1]);
}

test("the documents agree with the suite about how many tests there are", () => {
  const actual = declaredTests();
  const readme = claimedIn("README.md", /(\d+) tests through `node --test`/);

  assert.equal(readme, actual, `README.md says ${readme}; there are ${actual}`);
});
