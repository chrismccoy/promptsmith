import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "../../helpers/browser-modules.js";

const upload = await loadModule("upload");

const file = (name, size = 100, type = "") => ({ name, size, type });

test("the helper module exposes its public surface", () => {
  assert.ok(upload);
  assert.equal(typeof upload.validateFile, "function");
  assert.equal(typeof upload.validateContents, "function");
});

test("text prompt files are accepted by extension", () => {
  for (const name of [
    "agent.md",
    "system.txt",
    "schema.json",
    "config.yaml",
    "a.prompt",
  ]) {
    assert.equal(upload.validateFile(file(name)).ok, true, name);
  }
});

test("a text/* MIME type is accepted even with an unknown extension", () => {
  assert.equal(
    upload.validateFile(file("prompt.weird", 100, "text/plain")).ok,
    true,
  );
});

test("binary and document formats are refused before reading", () => {
  for (const name of ["payload.exe", "photo.png", "deck.pdf", "sheet.xlsx"]) {
    const result = upload.validateFile(file(name));
    assert.equal(result.ok, false, name);
    assert.match(result.error, /not supported/i);
  }
});

test("oversized files are refused before reading", () => {
  const result = upload.validateFile(file("big.md", upload.MAX_FILE_BYTES + 1));
  assert.equal(result.ok, false);
  assert.match(result.error, /too large/i);
});

test("a missing file is reported rather than thrown", () => {
  assert.equal(upload.validateFile(null).ok, false);
});

test("decoded contents are trimmed and returned", () => {
  const result = upload.validateContents("  You are a helpful assistant.  ", {
    maxChars: 100,
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, "You are a helpful assistant.");
});

test("empty or whitespace-only files are refused", () => {
  assert.equal(
    upload.validateContents("   \n\t ", { maxChars: 100 }).ok,
    false,
  );
  assert.match(upload.validateContents("", { maxChars: 100 }).error, /empty/i);
});

test("contents over the prompt limit are refused with the limit named", () => {
  const result = upload.validateContents("x".repeat(101), { maxChars: 100 });
  assert.equal(result.ok, false);
  assert.match(result.error, /101 characters/);
  assert.match(result.error, /limit is 100/);
});

test("binary content that slipped past the extension check is refused", () => {
  const withNul = `prompt text${String.fromCharCode(0)}more`;
  assert.equal(upload.looksBinary(withNul), true);
  assert.equal(upload.validateContents(withNul, { maxChars: 100 }).ok, false);

  const mojibake = "�".repeat(40) + "x".repeat(60);
  assert.equal(upload.looksBinary(mojibake), true);
});

test("ordinary prompt text is not mistaken for binary", () => {
  assert.equal(
    upload.looksBinary("ROLE\nYou are a senior prompt architect. - 100% ✅"),
    false,
  );
});

test("file sizes render in human units", () => {
  assert.equal(upload.formatBytes(512), "512 B");
  assert.equal(upload.formatBytes(2048), "2 KB");
  assert.equal(upload.formatBytes(1024 * 1024 * 3), "3.0 MB");
});
