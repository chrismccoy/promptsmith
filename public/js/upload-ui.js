import * as upload from "./upload.js";

const DROP_OUTLINE = "4px dashed var(--color-purple)";
const DROP_OUTLINE_OFFSET = "-8px";

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsText(file);
  });
}

function createUploadUi({ els, getMaxChars, onLoaded }) {
  let dragDepth = 0;

  function showError(message) {
    els.error.textContent = message;
    els.error.hidden = false;
  }

  function clearError() {
    els.error.hidden = true;
    els.error.textContent = "";
  }

  function showChip(file) {
    els.name.textContent = file.name;
    els.size.textContent = upload.formatBytes(file.size);
    els.chip.hidden = false;
  }

  function clearChip() {
    els.chip.hidden = true;
    els.name.textContent = "";
    els.size.textContent = "";
    els.input.value = "";
  }

  async function loadFile(file) {
    clearError();

    const allowed = upload.validateFile(file, {
      maxBytes: upload.MAX_FILE_BYTES,
    });
    if (!allowed.ok) {
      clearChip();
      showError(allowed.error);
      return;
    }

    let text;
    try {
      text = await readFileAsText(file);
    } catch {
      clearChip();
      showError(
        "That file could not be read. Try another file, or paste the text.",
      );
      return;
    }

    const maxChars = getMaxChars();
    const contents = upload.validateContents(text, {
      maxChars: maxChars === null ? Infinity : maxChars,
    });
    if (!contents.ok) {
      clearChip();
      showError(contents.error);
      return;
    }

    showChip(file);
    onLoaded(contents.text);
  }

  function clearDropState() {
    els.dropZone.style.outline = "";
    els.dropZone.style.outlineOffset = "";
  }

  let listening = false;

  function listen() {
    if (listening) return;
    listening = true;
    els.button.addEventListener("click", () => els.input.click());

    els.input.addEventListener("change", (event) => {
      const file = event.target.files && event.target.files[0];
      if (file) loadFile(file);
    });

    ["dragenter", "dragover"].forEach((name) => {
      els.dropZone.addEventListener(name, (event) => {
        if (
          !event.dataTransfer ||
          event.dataTransfer.types.indexOf("Files") === -1
        )
          return;
        event.preventDefault();
        if (name === "dragenter") dragDepth += 1;
        els.dropZone.style.outline = DROP_OUTLINE;
        els.dropZone.style.outlineOffset = DROP_OUTLINE_OFFSET;
      });
    });

    els.dropZone.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) clearDropState();
    });

    els.dropZone.addEventListener("drop", (event) => {
      if (!event.dataTransfer || !event.dataTransfer.files.length) return;
      event.preventDefault();
      dragDepth = 0;
      clearDropState();
      loadFile(event.dataTransfer.files[0]);
    });

    window.addEventListener("dragover", (event) => event.preventDefault());
    window.addEventListener("drop", (event) => event.preventDefault());
  }

  return { listen, loadFile, clearChip, clearError };
}

export { createUploadUi };
