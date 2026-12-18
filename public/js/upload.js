import { formatCount } from "./constants.js";

const ALLOWED_EXTENSIONS = [
  "txt",
  "md",
  "markdown",
  "mdx",
  "prompt",
  "text",
  "json",
  "yaml",
  "yml",
  "toml",
  "xml",
  "csv",
  "log",
  "tpl",
  "jinja",
  "j2",
];

const MAX_FILE_BYTES = 1024 * 1024;

function extensionOf(name) {
  const match = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
  return match ? match[1].toLowerCase() : "";
}

function validateFile(file, options) {
  const maxBytes = (options && options.maxBytes) || MAX_FILE_BYTES;
  if (!file) return { ok: false, error: "No file selected." };

  const extension = extensionOf(file.name);
  const typeIsText =
    typeof file.type === "string" && file.type.indexOf("text/") === 0;
  if (!typeIsText && ALLOWED_EXTENSIONS.indexOf(extension) === -1) {
    return {
      ok: false,
      error:
        "That file type is not supported. Upload a plain text file (.txt, .md, .json, .yaml…).",
    };
  }
  if (typeof file.size === "number" && file.size > maxBytes) {
    return {
      ok: false,
      error: `That file is too large. Upload a text file under ${Math.round(maxBytes / 1024)} KB.`,
    };
  }
  return { ok: true };
}

function looksBinary(text) {
  if (typeof text !== "string") return true;
  if (text.indexOf("\u0000") !== -1) return true;
  const replacements = (text.match(/\ufffd/g) || []).length;
  return replacements / Math.max(text.length, 1) > 0.01;
}

function validateContents(text, options) {
  const maxChars =
    options && typeof options.maxChars === "number"
      ? options.maxChars
      : Infinity;
  if (looksBinary(text)) {
    return {
      ok: false,
      error:
        "That file does not look like text. Upload a plain text prompt file.",
    };
  }
  const trimmed = String(text).trim();
  if (!trimmed) return { ok: false, error: "That file is empty." };
  if (trimmed.length > maxChars) {
    return {
      ok: false,
      error: `That file is ${formatCount(trimmed.length)} characters - the limit is ${formatCount(maxChars)}.`,
    };
  }
  return { ok: true, text: trimmed };
}

function formatBytes(bytes) {
  if (typeof bytes !== "number" || !isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export {
  MAX_FILE_BYTES,
  validateFile,
  validateContents,
  looksBinary,
  formatBytes,
};
