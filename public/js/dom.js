import { ICONS } from "./constants.js";
const NS = "http://www.w3.org/2000/svg";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs))
    node.setAttribute(key, value);
  return node;
}

function icon(name) {
  const node = svgEl("svg", { viewBox: "0 0 24 24" });
  node.setAttribute("aria-hidden", "true");
  if (!ICONS[name]) console.warn(`[dom] unknown icon "${name}"`);
  node.appendChild(svgEl("path", { d: ICONS[name] || "" }));
  return node;
}

function iconTile(family, content) {
  const tile = el("span", `icon-tile ${family}`);
  tile.setAttribute("aria-hidden", "true");
  if (typeof content === "string") tile.textContent = content;
  else tile.appendChild(content);
  return tile;
}

function clear(node) {
  node.textContent = "";
  return node;
}

export { el, svgEl, icon, iconTile, clear };
