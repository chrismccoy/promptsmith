const DEFAULT_MS = 6000;

const FADE_MS = 300;

function dismiss(element) {
  element.style.transition = `opacity ${FADE_MS}ms ease`;
  element.style.opacity = "0";
  window.setTimeout(() => element.remove(), FADE_MS);
}

function watchNotices() {
  for (const element of document.querySelectorAll("[data-dismiss-after]")) {
    const after = Number(element.dataset.dismissAfter);
    window.setTimeout(
      () => dismiss(element),
      Number.isFinite(after) && after > 0 ? after : DEFAULT_MS,
    );
  }
}

watchNotices();
