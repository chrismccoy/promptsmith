import { el, icon, clear } from "./dom.js";

const CLICK_LOCK_MS = 900;
const ACTIVATION_BAND = 0.25;

function currentSectionId(sections, { band, atBottom }) {
  if (!sections.length) return null;
  if (atBottom) return sections[sections.length - 1].id;

  let current = sections[0].id;
  for (const section of sections) {
    if (section.top - band <= 0) current = section.id;
  }
  return current;
}

function createNav(navEl) {
  if (!navEl) {
    return { build() {}, sync() {}, reset() {}, listen() {} };
  }

  let links = new Map();
  let sectionIds = [];
  let lockUntil = 0;
  let queued = false;

  function setActive(id) {
    links.forEach((link, key) => {
      if (key === id) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    });
  }

  function sync() {
    if (!sectionIds.length || Date.now() < lockUntil) return;

    const sections = sectionIds
      .map((id) => ({ id, node: document.getElementById(id) }))
      .filter((entry) => entry.node)
      .map((entry) => ({
        id: entry.id,
        top: entry.node.getBoundingClientRect().top,
      }));

    const atBottom =
      window.scrollY + window.innerHeight >=
      document.documentElement.scrollHeight - 2;
    const current = currentSectionId(sections, {
      band: window.innerHeight * ACTIVATION_BAND,
      atBottom,
    });
    if (current) setActive(current);
  }

  function build(sections) {
    clear(navEl);
    links = new Map();

    sections.forEach(([id, label, iconName], index) => {
      const link = el("a", "nav-item press");
      link.href = `#${id}`;
      link.append(icon(iconName), document.createTextNode(label));
      if (index === 0) link.setAttribute("aria-current", "true");

      link.addEventListener("click", (event) => {
        const target = document.getElementById(id);
        if (!target) return;
        event.preventDefault();
        lockUntil = Date.now() + CLICK_LOCK_MS;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        setActive(id);
      });

      navEl.appendChild(link);
      links.set(id, link);
    });

    sectionIds = sections
      .map(([id]) => id)
      .filter((id) => document.getElementById(id));
    sync();
  }

  function reset() {
    clear(navEl);
    links = new Map();
    sectionIds = [];
  }

  let listening = false;

  function listen() {
    if (listening) return;
    listening = true;
    window.addEventListener(
      "scroll",
      () => {
        if (queued) return;
        queued = true;
        window.requestAnimationFrame(() => {
          queued = false;
          sync();
        });
      },
      { passive: true },
    );
    window.addEventListener("resize", sync);
  }

  return { build, sync, reset, listen };
}

export { createNav, currentSectionId };
