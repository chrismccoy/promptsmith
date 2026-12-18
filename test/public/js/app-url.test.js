import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const source = fs.readFileSync(path.join(root, "public/js/editor.js"), "utf8");

test("a finished review replaces the URL rather than pushing one", () => {
  assert.match(
    source,
    /history\.replaceState/,
    "pushState would put the empty editor behind the back button",
  );
  assert.ok(!/history\.pushState/.test(source));
});

test("the URL is built from the permalink, not from anything the model wrote", () => {
  const call = source.match(/replaceState\([^;]*\);/s);
  assert.ok(call, "no replaceState call found");
  assert.match(
    call[0],
    /`\/e\/\$\{publicId\}`/,
    "the path is /e/<permalink> and nothing else",
  );
});

test("a review with no usable permalink leaves the URL alone", () => {
  assert.match(
    source,
    /typeof publicId !== 'string'/,
    "a server that sends no permalink must not produce /e/undefined",
  );
});

test("typing does not re-enable the button when the balance is empty", () => {
  const update = source.match(/function updateCharCount\(\)[^}]*}/s);

  assert.ok(update, "updateCharCount not found");
  assert.match(
    update[0],
    /creditsLeft/,
    "updateCharCount owns the disabled state, so it must consider the balance",
  );
});

test("a stored result page does not decrement the balance", () => {
  assert.match(source, /if \(!data\.created_at\) spendOneCredit\(\);/);
});

test("the share controls act on the permalink the page was rendered with", () => {
  assert.match(
    source,
    /`\/api\/evaluations\/\$\{currentId\}\/share`/,
    "the share URL interpolates the stored permalink and nothing else",
  );
  assert.match(
    source,
    /if \(typeof currentId !== 'string' \|\| !currentId\) return;/,
    "and refuses to build one when there is no permalink yet",
  );
  assert.ok(
    !/\/api\/evaluations\/\$\{[^}]*prompt[^}]*\}/.test(source),
    "nothing the model wrote reaches a URL",
  );
});

test("the share link is shown as text, never as markup", () => {
  const shareBlock = source.match(/function showShareLink[\s\S]*?\n  }/);
  assert.ok(shareBlock, "showShareLink not found");
  assert.ok(
    !/innerHTML/.test(shareBlock[0]),
    "a URL from the server still goes in as text, so the habit holds everywhere",
  );
});

test("the revise link names the editor directly, not the front page", () => {
  const call = source.match(/reviseBtn\.href = `[^`]+`/);
  assert.ok(call, "no revise link is built");
  assert.match(call[0], /`\/review\?revise=\$\{data\.public_id\}`/);
  assert.ok(
    !/`\/\?revise=/.test(source),
    "a revise link through / loses its parameter",
  );
});

test("a failed evaluation tells the rail why there is no score", () => {
  const call = source.match(/scoreCard\.reset\([^)]*\)/);
  assert.ok(call, "the card is not reset on the error path");
  assert.match(
    call[0],
    /note:/,
    "the idle sentence would say a score is on its way",
  );
});
