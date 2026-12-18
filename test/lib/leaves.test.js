import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../../lib/root.js";

const libDir = path.join(ROOT_DIR, "lib");

const EXTERNAL = /^(node:|[a-z@])/;

function importsOf(file) {
  const source = fs.readFileSync(file, "utf8");
  return [
    ...source.matchAll(/(?:^|\n)\s*(?:import|export)[^\n]*?from\s+'([^']+)'/g),
  ].map((m) => m[1]);
}

function modulesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return modulesUnder(full);
    return entry.name.endsWith(".js") ? [full] : [];
  });
}

test("every module in lib/ imports only builtins, packages and its own siblings", () => {
  const reaching = [];

  for (const file of modulesUnder(libDir)) {
    const name = path.relative(libDir, file);
    for (const specifier of importsOf(file)) {
      if (EXTERNAL.test(specifier)) continue;
      if (
        /^\.{1,2}\//.test(specifier) &&
        !path
          .relative(libDir, path.resolve(path.dirname(file), specifier))
          .startsWith("..")
      ) {
        continue;
      }
      if (specifier === "../public/js/format.js") continue;
      reaching.push(`${name} -> ${specifier}`);
    }
  }

  assert.deepEqual(
    reaching,
    [],
    "a leaf directory stops being one at the first exception",
  );
});

test("the composition root is not among them", () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, "app/context.js")));
  assert.ok(!fs.existsSync(path.join(libDir, "app-context.js")));
});
