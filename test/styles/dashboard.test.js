import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const NOT_PORTED = {
  "pub-header-sticky":
    "imageforge has a public gallery; this app has no such shell",
  "pub-header": "as above",
  "pub-main": "as above",
  "pub-foot": "as above",
  "pub-head": "a public listing heading; no equivalent page here",
  "pub-grid": "a grid of image tiles; this app lists text, not pictures",
  "pub-tile": "as above",
  "pub-narrow": "a single image page; no equivalent",
  "pub-centre": "replaced by the panel shell, which centres its own column",
  "owner-only": "marks the owner viewing their own public page; no such page",
  "shot-frame": "frames a picture; this app shares scorecards, not images",
  "shot-body": "as above",
  "prompt-label": "part of the public image page",
  "prompt-text": "as above",
  "meta-row": "as above",
  "act-row": "as above",
  stars: "imageforge rates images; this app scores prompts on its own scale",
};

const css = fs.readFileSync(
  path.join(root, "public/css/dashboard.css"),
  "utf8",
);

test("nothing is recorded as skipped that was actually ported", () => {
  const stale = Object.keys(NOT_PORTED).filter((name) =>
    css.includes(`.${name}`),
  );
  assert.deepEqual(
    stale,
    [],
    `recorded as skipped but present: ${stale.join(", ")}`,
  );
});

test("the port kept the reference’s names", () => {
  for (const name of [
    ".card",
    ".btn",
    ".btn-quiet",
    ".chip",
    ".empty",
    ".field-label",
  ]) {
    assert.ok(css.includes(name), `${name} was renamed rather than ported`);
  }
});

test("the dashboard palette is defined as tokens", () => {
  const source = fs.readFileSync(path.join(root, "src/dashboard.css"), "utf8");
  assert.match(
    source,
    /--color-brand-600:\s*#4f46e5/,
    "the brand colour, as the reference has it",
  );
});

test("clay keeps its own sheet, and loses the rules nothing uses", () => {
  const clay = fs.readFileSync(path.join(root, "src/tailwind.css"), "utf8");

  assert.ok(
    !clay.includes(".pager-link"),
    "the numbered pager went with the listings",
  );
  assert.ok(
    !clay.includes(".data-table"),
    "dashboard components do not leak into clay",
  );
});

test("Font Awesome is vendored, not fetched from a CDN", () => {
  const head = fs.readFileSync(
    path.join(root, "views/partials/head.ejs"),
    "utf8",
  );

  assert.match(head, /\/vendor\/fontawesome\/css\/all\.min\.css/);
  assert.ok(
    !/https?:\/\/[^"]*fontawesome/.test(head),
    "no third party in the critical path",
  );
  assert.ok(
    fs.existsSync(path.join(root, "public/vendor/fontawesome/css/all.min.css")),
    "and the file is actually committed",
  );
});

test("the head defaults to clay, so the review pages need no local", () => {
  const head = fs.readFileSync(
    path.join(root, "views/partials/head.ejs"),
    "utf8",
  );
  assert.match(head, /locals\.stylesheet \?\? '\/css\/app\.css'/);
});

test("a count badge is square, and the toggle it sits near is not", () => {
  const pill = /\.pill\{[^}]*border-radius:var\(--radius-md\)/.exec(css);
  assert.ok(pill, "the badge is no longer square-cornered");
  assert.ok(
    !/\.pill\{[^}]*border-radius:3\.40282e38px/.test(css),
    "and is not a capsule",
  );

  const toggle = fs.readFileSync(
    path.join(root, "views/partials/toggle.ejs"),
    "utf8",
  );
  assert.match(
    toggle,
    /rounded-full/,
    "a switch is round; squaring it would be the same sweep",
  );
});

test("a chosen option in a strip is coloured by the checked state, not by the server", () => {
  assert.match(
    css,
    /\.choice-option:is\(:where\(\.peer\):checked~\*\)\{[^}]*var\(--color-brand-600\)/,
  );
  assert.match(
    css,
    /\.choice-strip\{[^}]*flex-wrap:wrap/,
    "eight labels will not fit one row",
  );
});
