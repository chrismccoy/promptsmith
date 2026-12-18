import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "../../helpers/browser-modules.js";

const { createScoreCard } = await loadModule("score-card");

function fakeNode() {
  return {
    className: "",
    textContent: "",
    hidden: false,
    style: {},
    attributes: {},
    classList: { add() {}, remove() {} },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
  };
}

function makeCard() {
  const els = {
    card: fakeNode(),
    figure: fakeNode(),
    word: fakeNode(),
    note: fakeNode(),
    gauge: fakeNode(),
    arcs: fakeNode(),
    needle: fakeNode(),
    needleRotate: fakeNode(),
  };
  const drawn = [];
  const chart = {
    drawGauge: (_target, active) => drawn.push(active),
    pointNeedle: () => {},
  };
  return { card: createScoreCard(els, chart), els, drawn };
}

test("a reset card still draws its dial", () => {
  const { card, els, drawn } = makeCard();

  card.reset();

  assert.deepEqual(
    drawn,
    [false],
    "the empty track is drawn, not cleared away",
  );
  assert.notEqual(
    els.gauge.style.opacity,
    "0.45",
    "a pale track at 45% on a white card is a panel that looks broken",
  );
  assert.equal(
    els.figure.textContent,
    "-",
    "and there is still no score to show",
  );
  assert.equal(
    els.needle.attributes.hidden,
    "",
    "a needle would point at a score nobody gave",
  );
});

test("a reset card says why there is no score, when the caller knows", () => {
  const { card, els } = makeCard();

  card.reset({ note: "Nothing was scored." });

  assert.equal(els.note.textContent, "Nothing was scored.");
});

test("a reset card falls back to the waiting sentence", () => {
  const { card, els } = makeCard();

  card.reset();

  assert.match(els.note.textContent, /score lands here/i);
});
