import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadModule } from "../../helpers/browser-modules.js";
import {
  EVALUATION_RESPONSE_FIELDS,
  STORED_ONLY_FIELDS,
  storedEvaluationSchema,
} from "../../../domain/contract.js";
import { formatCount, DISPLAY_LOCALE } from "../../../lib/format.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const constants = await loadModule("constants");

test("the client reads exactly the fields the server publishes", () => {
  assert.deepEqual(
    [...constants.RESPONSE_FIELDS].sort(),
    [...EVALUATION_RESPONSE_FIELDS].sort(),
    "a field added or renamed on one side must be reflected on the other",
  );
});

test("the client reads exactly the extra fields a stored record adds", () => {
  assert.deepEqual(
    [...constants.STORED_ONLY_FIELDS].sort(),
    [...STORED_ONLY_FIELDS].sort(),
    "a result page renders from the stored shape, so both sides must agree on it",
  );

  const stored = Object.keys(storedEvaluationSchema.shape);
  for (const field of STORED_ONLY_FIELDS) {
    assert.ok(
      stored.includes(field),
      `${field} is declared stored-only but is not in the stored schema`,
    );
    assert.ok(
      !EVALUATION_RESPONSE_FIELDS.includes(field),
      `${field} is in the live response, so it is not stored-only`,
    );
  }
});

test("the fields the client declares are exactly the ones it reads off the payload", () => {
  const clientSource = ["app.js", "editor.js", "render.js", "chart.js"]
    .map((name) => fs.readFileSync(path.join(root, "public/js", name), "utf8"))
    .join("\n");

  const read = new Set(
    [...clientSource.matchAll(/\bdata\.([A-Za-z_]+)\b/g)].map((m) => m[1]),
  );

  const shouldBeRead = constants.RESPONSE_FIELDS;

  for (const field of shouldBeRead) {
    assert.ok(
      read.has(field),
      `${field} is declared in RESPONSE_FIELDS but never read as data.${field}`,
    );
  }
  const promised = [
    ...constants.RESPONSE_FIELDS,
    ...constants.STORED_ONLY_FIELDS,
  ];
  for (const field of read) {
    assert.ok(
      promised.includes(field),
      `the client reads data.${field}, which neither contract promises`,
    );
  }
});

test("the page loads one module entry point, and the client keeps no globals", () => {
  const html = fs.readFileSync(
    path.join(root, "views/partials/shell-close.ejs"),
    "utf8",
  );
  const scripts = [...html.matchAll(/<script([^>]*)src="\/js\/([\w-]+)\.js"/g)];
  const modules = scripts.filter((script) => /type="module"/.test(script[1]));

  assert.deepEqual(
    modules.map((module) => module[2]).sort(),
    ["app", "score-rail"],
    "the import graph is the browser's job, not the markup's",
  );

  assert.deepEqual(
    scripts.map((script) => script[2]).sort(),
    ["app", "page", "score-rail"],
    "and nothing else is loaded",
  );

  for (const file of fs.readdirSync(path.join(root, "public/js"))) {
    const source = fs.readFileSync(path.join(root, "public/js", file), "utf8");
    assert.ok(
      !/\b(?:window|globalThis|root)\.Prompt\w+\s*=/.test(source),
      `${file} attaches itself to a global instead of exporting`,
    );
  }
});

test("every client module is reachable from a page that loads one", () => {
  const views = path.join(root, "views");

  const templates = fs
    .readdirSync(views, { recursive: true })
    .filter((name) => String(name).endsWith(".ejs"))
    .map((name) => path.join(views, String(name)));

  const entries = new Set();
  for (const template of templates) {
    const markup = fs.readFileSync(template, "utf8");
    for (const [, file] of markup.matchAll(/src="\/js\/([\w-]+\.js)"/g))
      entries.add(file);
  }

  assert.ok(entries.size > 0, "no page loads any client module");

  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const name = queue.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const source = fs.readFileSync(path.join(root, "public/js", name), "utf8");
    for (const [, spec] of source.matchAll(/from '\.\/([\w-]+\.js)'/g))
      queue.push(spec);
  }

  const onDisk = fs
    .readdirSync(path.join(root, "public/js"))
    .filter((f) => f.endsWith(".js"));
  assert.deepEqual(
    [...seen].sort(),
    onDisk.sort(),
    "every file is imported by something a page loads, and every import exists",
  );
});

test("printing opens what the screen keeps folded away", () => {
  const sheet = fs.readFileSync(path.join(root, "src/tailwind.css"), "utf8");
  const print = sheet.slice(sheet.indexOf("@media print"));

  assert.match(print, /details::details-content/, "the stylesheet opens them");
  assert.match(print, /content-visibility: visible/);

  const script = fs.readFileSync(path.join(root, "public/js/page.js"), "utf8");
  assert.match(
    script,
    /beforeprint/,
    "and the script opens them where that is not supported",
  );
  assert.match(script, /afterprint/, "and puts them back");
});

test("both sides write a number with the same function, not the same output", () => {
  assert.equal(
    constants.formatCount,
    formatCount,
    "the client re-exports the server's",
  );
  assert.equal(constants.DISPLAY_LOCALE, DISPLAY_LOCALE);
});

test("and it still writes what both sides expect", () => {
  const cases = [
    [0, "0"],
    [999, "999"],
    [1000, "1,000"],
    [20_000, "20,000"],
    [1_234_567, "1,234,567"],
  ];

  for (const [value, written] of cases) {
    assert.equal(formatCount(value), written, String(value));
  }
});

test("the shared module is reachable at the path the browser imports it from", async () => {
  const served = path.join(root, "public/js/format.js");
  assert.ok(fs.existsSync(served), "the browser would 404 on its own import");

  const code = fs
    .readFileSync(served, "utf8")
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
  assert.doesNotMatch(
    code,
    /\bdocument\b|\bwindow\b/,
    "it must stay free of the DOM",
  );
});
