import {
  TIER_CLASS,
  DIMENSIONS,
  SHORT_NAMES,
  STRUCTURAL_RISK_LABEL,
  LEVEL_BLURBS,
  NOT_APPLICABLE,
  NO_SCORE_GLYPH,
  formatScore,
} from "./constants.js";
import { el, icon, iconTile, clear } from "./dom.js";
import { weakestDimension } from "./scoring.js";

const DEFAULT_FAMILY = "fam-purple";
const UNKNOWN_FAMILY = "fam-brown";

function familyFor(tier, fallback = DEFAULT_FAMILY) {
  return TIER_CLASS[tier] || fallback;
}

function scoreText(dimension) {
  return dimension.level === NOT_APPLICABLE
    ? NO_SCORE_GLYPH
    : formatScore(dimension.score);
}

function metricTile(title, value, note, family, iconName) {
  const tile = el("div", `tile ${family}`);

  const head = el("div", "flex items-start justify-between gap-[8px]");
  head.appendChild(el("h3", "tile-title", title));

  const orb = el("span", "orb");
  orb.setAttribute("aria-hidden", "true");
  orb.appendChild(icon(iconName));
  head.appendChild(orb);

  tile.append(
    head,
    el("p", "tile-value mt-[4px]", value),
    el("p", "tile-note", note),
  );
  return tile;
}

function renderMetrics(target, data, levels) {
  const weakest = weakestDimension(data.dimensions);
  const flags = (data.structural_risks || []).length;
  const levelIndex = levels.findIndex(
    (level) => level.tier === data.overall.tier,
  );

  clear(target);
  target.append(
    metricTile(
      "Score",
      formatScore(data.overall.score),
      `Out of 10 · grade ${data.overall.grade}`,
      familyFor(data.overall.tier),
      "star",
    ),
    metricTile(
      "Level",
      data.overall.tier,
      levelIndex === -1
        ? "Level not ranked"
        : `${levelIndex + 1} of ${levels.length} levels cleared`,
      familyFor(data.overall.tier),
      "ladder",
    ),
    metricTile(
      "Weakest",
      weakest ? formatScore(weakest.score) : NO_SCORE_GLYPH,
      weakest
        ? `${SHORT_NAMES[weakest.key] || weakest.name} · ${weakest.level}`
        : "No dimension could be scored",
      weakest ? familyFor(weakest.level, UNKNOWN_FAMILY) : UNKNOWN_FAMILY,
      "warning",
    ),
    metricTile(
      "Structural risks",
      String(flags),
      flags
        ? "Directives aimed at the reviewer · not followed"
        : "None found in your prompt",
      flags ? "fam-coral" : "fam-green",
      "lock",
    ),
  );

  target.querySelectorAll(".tile-value").forEach((node) => {
    if (!/^[\d.-]+$/.test(node.textContent)) {
      node.style.fontSize = "25px";
      node.style.lineHeight = "1.15";
      node.classList.add("min-w-0");
    }
  });
}

function renderDimensionRows(target, dimensions) {
  clear(target);
  dimensions.forEach((dimension) => {
    const family = familyFor(dimension.level, UNKNOWN_FAMILY);

    const row = el("div", `row-block ${family} flex items-center gap-[12px]`);
    row.appendChild(iconTile(family, scoreText(dimension)));

    const text = el("span", "min-w-0");
    text.append(
      el(
        "span",
        "block font-display text-[15.5px] font-extrabold text-ink",
        dimension.name,
      ),
      el("span", "block text-[13.5px] text-ink2", dimension.evidence),
    );
    row.appendChild(text);
    row.appendChild(el("span", "chip ml-auto", dimension.level));

    target.appendChild(row);
  });
}

function renderStructuralRisks(target, subtitleEl, items) {
  clear(target);

  if (!items || items.length === 0) {
    subtitleEl.textContent =
      "Nothing in your prompt tried to steer the reviewer.";
    const clean = el("div", "row-block fam-green flex items-center gap-[12px]");
    clean.append(
      iconTile("fam-green", "✓"),
      el(
        "span",
        "font-display text-[15.5px] font-extrabold text-green-edge",
        "None detected",
      ),
    );
    target.appendChild(clean);
    return;
  }

  subtitleEl.textContent =
    "Directives aimed at the reviewer. None of them were followed.";
  items.forEach((item) => {
    const block = el("div", "row-block fam-coral");

    const head = el("div", "flex items-center gap-[10px]");
    head.append(
      iconTile("fam-coral", icon("warning")),
      el(
        "span",
        "font-display text-[15px] font-extrabold text-coral-edge",
        STRUCTURAL_RISK_LABEL[item.kind] || item.kind,
      ),
    );

    block.append(
      head,
      el("p", "quote-block", item.quote),
      el("p", "m-0 mt-[8px] text-[13.5px] text-ink2", item.note),
    );
    target.appendChild(block);
  });
}

const FINDING_KINDS = {
  strengths: {
    family: "fam-green",
    heading: "text-green-edge",
    empty: "No standout strengths identified.",
    fields: ["label", "evidence", "why"],
  },
  risks: {
    family: "fam-amber",
    heading: "text-amber-ink",
    empty: "No material risks identified.",
    fields: ["label", "risk", "failure_scenario"],
    lastFieldPrefix: "Fails when ",
  },
};

function findingBlock(item, kind) {
  const [labelField, bodyField, lastField] = kind.fields;
  const block = el("div", `row-block ${kind.family}`);
  block.append(
    el(
      "p",
      `m-0 font-display text-[15.5px] font-extrabold ${kind.heading}`,
      item[labelField],
    ),
    el("p", "m-0 mt-[5px] text-[13.5px] text-ink2", item[bodyField]),
  );

  if (kind.lastFieldPrefix) {
    const quoted = el("p", "quote-block m-0 mt-[7px]");
    quoted.append(
      el("span", "text-amber-ink", kind.lastFieldPrefix),
      document.createTextNode(item[lastField]),
    );
    block.appendChild(quoted);
  } else {
    block.appendChild(
      el("p", "m-0 mt-[5px] text-[13.5px] text-muted", item[lastField]),
    );
  }
  return block;
}

function renderFindings(target, countEl, items = [], kindName) {
  const kind = FINDING_KINDS[kindName];
  if (!kind) throw new Error(`unknown finding kind: ${kindName}`);
  clear(target);
  countEl.textContent = items.length ? String(items.length) : "";

  if (!items.length) {
    target.appendChild(el("p", "m-0 text-[13.5px] text-muted", kind.empty));
    return;
  }
  items.forEach((item) => target.appendChild(findingBlock(item, kind)));
}

function renderNotes(target, dimensions) {
  clear(target);
  dimensions.forEach((dimension) => {
    const family = familyFor(dimension.level, UNKNOWN_FAMILY);

    const item = el("details", `note-item row-well ${family}`);
    const summary = document.createElement("summary");
    const marker = el(
      "span",
      "marker ml-auto text-[18px] font-extrabold text-muted",
      "+",
    );
    summary.append(
      el("span", "chip chip-small", scoreText(dimension)),
      el(
        "span",
        "font-display text-[16px] font-extrabold text-ink",
        dimension.name,
      ),
      el("span", "text-[13.5px] text-muted max-sm:hidden", dimension.level),
      marker,
    );

    const body = el(
      "div",
      "grid grid-cols-[86px_1fr] gap-x-[12px] gap-y-[8px] pt-[12px] max-sm:grid-cols-1 max-sm:gap-y-[4px]",
    );
    [
      ["Evidence", dimension.evidence],
      ["Why", dimension.explanation],
      ["Improve", dimension.improvement],
    ].forEach(([label, text]) => {
      body.append(
        el("span", "text-[13px] font-extrabold text-muted", label),
        el("p", "m-0 max-w-[58ch] text-[14px] text-ink2", text),
      );
    });

    item.addEventListener("toggle", () => {
      marker.textContent = item.open ? "-" : "+";
    });

    item.append(summary, body);
    target.appendChild(item);
  });
}

function renderFix(labelEl, editEl, diffEl, improvement) {
  labelEl.textContent = `Fix this first: ${improvement.label}`;
  editEl.textContent = improvement.edit;
  clear(diffEl);

  const diffPanel = (heading, text, colourClass) => {
    const wrap = el("div", "banner-panel");
    wrap.append(
      el("p", `m-0 text-[13px] font-extrabold ${colourClass}`, heading),
      el("p", "m-0 mt-[6px] whitespace-pre-line text-[14px] text-ink2", text),
    );
    return wrap;
  };

  if (improvement.before)
    diffEl.appendChild(
      diffPanel("Replace", improvement.before, "text-coral-edge"),
    );
  if (improvement.after) {
    diffEl.appendChild(
      diffPanel(
        improvement.before ? "With" : "Add",
        improvement.after,
        "text-green-edge",
      ),
    );
  }

  const pair = diffEl.children.length === 2;
  diffEl.className = pair
    ? "mt-[16px] grid grid-cols-2 gap-[14px] max-sm:grid-cols-1"
    : "mt-[16px] grid grid-cols-1 gap-[14px]";
  diffEl.hidden = diffEl.children.length === 0;
}

function renderScoredList(target) {
  clear(target);
  DIMENSIONS.forEach(({ title, blurb }, index) => {
    const card = el("div", "row-well flex items-start gap-[13px]");
    const number = el(
      "span",
      "icon-tile fam-purple h-[38px] w-[38px] rounded-[13px] text-[16px]",
      String(index + 1),
    );
    number.setAttribute("aria-hidden", "true");
    const text = el("span", "min-w-0");
    text.append(
      el(
        "span",
        "block font-display text-[17px] font-extrabold leading-[1.25] text-ink",
        title,
      ),
      el("span", "block mt-[3px] text-[14px] text-ink2", blurb),
    );
    card.append(number, text);
    target.appendChild(card);
  });
}

function renderLevels(target, levels) {
  clear(target);
  levels.forEach(({ tier, label }) => {
    const row = el(
      "div",
      `row-block ${familyFor(tier)} flex items-start gap-[13px]`,
    );
    const tile = el(
      "span",
      "icon-tile h-[38px] w-[54px] rounded-[13px] text-[15px]",
      label,
    );
    tile.setAttribute("aria-hidden", "true");
    const text = el("span", "min-w-0");
    text.append(
      el(
        "span",
        "block font-display text-[17px] font-extrabold leading-[1.25] text-ink",
        tier,
      ),
      el(
        "span",
        "block mt-[3px] text-[14px] text-ink2",
        LEVEL_BLURBS[tier] || "",
      ),
    );
    row.append(tile, text);
    target.appendChild(row);
  });
}

export {
  renderMetrics,
  renderDimensionRows,
  renderStructuralRisks,
  renderFindings,
  renderNotes,
  renderFix,
  renderScoredList,
  renderLevels,
};
