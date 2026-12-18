import test from "node:test";
import assert from "node:assert/strict";
import { CONTENT_KEYS, contentDefaults } from "../../domain/content/index.js";
import {
  formFromDocument,
  contentFromForm,
} from "../../domain/content/form.js";
import { formSections } from "../../domain/content/sections.js";
import {
  withRowAdded,
  withRowRemoved,
  withRowMoved,
} from "../../domain/content/rows.js";

const asForm = () => formFromDocument("pricing", contentDefaults().pricing);

test("a document survives the round trip through a form unchanged", () => {
  const result = contentFromForm("pricing", asForm());

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.value, contentDefaults().pricing);
});

test("prices are typed in dollars and stored in cents", () => {
  const form = { ...asForm(), "plans.1.cents": "29" };

  const result = contentFromForm("pricing", form);

  assert.equal(result.ok, true, result.error);
  assert.equal(result.value.plans[1].cents, 2900);
});

test("a price that is not a price is refused, quoting what was typed", () => {
  const result = contentFromForm("pricing", {
    ...asForm(),
    "plans.1.cents": "19.999",
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /whole/i, "it says what is wrong");
  assert.match(result.error, /19\.999/, "and quotes what was typed");
});

test("the radio decides which plan is highlighted, and only one can be", () => {
  const result = contentFromForm("pricing", {
    ...asForm(),
    "plans.chosen": "2",
  });

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    result.value.plans.map((plan) => plan.highlighted),
    [false, false, true],
  );
});

test("a form with no plan highlighted is refused by the schema, not silently fixed", () => {
  const form = { ...asForm() };
  delete form["plans.chosen"];

  const result = contentFromForm("pricing", form);

  assert.equal(result.ok, false);
  assert.match(result.error, /exactly one/i);
});

test("features are one per line, and blank lines are not features", () => {
  const form = { ...asForm(), "plans.0.features": "One\n\n  Two  \n" };

  const result = contentFromForm("pricing", form);

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.value.plans[0].features, ["One", "Two"]);
});

test("a plan count that was tampered with is refused rather than looped over", () => {
  for (const count of ["0", "-1", "9", "lots", undefined]) {
    const result = contentFromForm("pricing", {
      ...asForm(),
      "plans.count": count,
    });
    assert.equal(result.ok, false, String(count));
  }
});

test("every field the editor renders is a field the parser reads back", () => {
  const values = asForm();
  const rendered = formSections("pricing", values)
    .flatMap((section) => section.fields)
    .map((field) => field.name);

  for (const name of Object.keys(values)) {
    if (name.endsWith(".count")) continue;
    assert.ok(rendered.includes(name), `${name} is parsed but never rendered`);
  }
  for (const name of rendered) {
    assert.ok(
      name in values || name.endsWith(".chosen"),
      `${name} is rendered but never parsed`,
    );
  }
});

test("every field has a label, because a bare key is not an editor", () => {
  for (const section of formSections("pricing", asForm())) {
    assert.ok(section.title, "a section with no title");
    for (const field of section.fields)
      assert.ok(field.label, `${field.name} has no label`);
  }
});

test("an unchecked box is a switched-off plan, not a missing field", () => {
  const form = { ...asForm() };
  delete form["plans.2.enabled"];

  const result = contentFromForm("pricing", form);

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    result.value.plans.map((plan) => plan.enabled),
    [true, true, false],
  );
});

test("a fourth switched-on plan is refused, and the form is not quietly trimmed", () => {
  const form = withRowAdded("pricing", asForm(), "plans");
  form["plans.3.enabled"] = "on";
  form["plans.3.name"] = "Extra";
  form["plans.3.id"] = "extra";
  form["plans.3.blurb"] = "One more";
  form["plans.3.cents"] = "99";
  form["plans.3.credits"] = "100";
  form["plans.3.features"] = "Something";

  const result = contentFromForm("pricing", form);

  assert.equal(result.ok, false);
  assert.match(result.error, /three/i);
});

test("adding a plan gives a switched-off row, and changes nothing else", () => {
  const before = asForm();

  const after = withRowAdded("pricing", before, "plans");

  assert.equal(after["plans.count"], "4");
  assert.equal(
    after["plans.3.enabled"],
    undefined,
    "a new plan starts switched off",
  );
  assert.equal(
    after["plans.3.cadence"],
    "month",
    "and with a cadence the select can show",
  );
  assert.equal(after.heading, before.heading);
  assert.equal(after["plans.1.name"], before["plans.1.name"]);
});

test("removing a plan closes the gap, so the rows stay a list", () => {
  const before = asForm();

  const after = withRowRemoved("pricing", before, "plans", 0);

  assert.equal(after["plans.count"], "2");
  assert.equal(
    after["plans.0.name"],
    before["plans.1.name"],
    "the rest moved up",
  );
  assert.equal(after["plans.2.name"], undefined, "and nothing is left behind");

  const result = contentFromForm("pricing", after);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.value.plans.length, 2);
});

test("removing the highlighted plan moves the highlight rather than losing it", () => {
  const before = asForm();
  const highlighted = Number(before["plans.chosen"]);

  const after = withRowRemoved("pricing", before, "plans", highlighted);

  assert.notEqual(after["plans.chosen"], undefined);
  const result = contentFromForm("pricing", after);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.value.plans.filter((plan) => plan.highlighted).length, 1);
});

test("removing down to the last plan is refused rather than emptying the page", () => {
  let form = withRowRemoved("pricing", asForm(), "plans", 0);
  form = withRowRemoved("pricing", form, "plans", 0);

  assert.equal(
    withRowRemoved("pricing", form, "plans", 0),
    null,
    "the last plan stays",
  );
});

test("a list row can be added, removed and moved, and the rest keep their values", () => {
  const before = asForm();

  const added = withRowAdded("pricing", before, "billing.entries");
  assert.equal(added["billing.entries.count"], "5");
  assert.equal(
    added["billing.entries.4.question"],
    "",
    "a new row starts empty",
  );
  assert.equal(
    added["billing.entries.0.question"],
    before["billing.entries.0.question"],
  );

  const moved = withRowMoved("pricing", before, "billing.entries", 0, "down");
  assert.equal(
    moved["billing.entries.0.question"],
    before["billing.entries.1.question"],
  );
  assert.equal(
    moved["billing.entries.1.question"],
    before["billing.entries.0.question"],
  );

  const removed = withRowRemoved("pricing", before, "billing.entries", 0);
  assert.equal(removed["billing.entries.count"], "3");
  assert.equal(
    removed["billing.entries.0.question"],
    before["billing.entries.1.question"],
    "the gap closed",
  );
  assert.equal(
    removed["billing.entries.3.question"],
    undefined,
    "and nothing was left behind",
  );
});

test("moving past either end changes nothing rather than wrapping", () => {
  const before = asForm();

  assert.deepEqual(
    withRowMoved("pricing", before, "billing.entries", 0, "up"),
    before,
  );
  assert.deepEqual(
    withRowMoved("pricing", before, "billing.entries", 3, "down"),
    before,
  );
});

test("an operator list refuses to be emptied", () => {
  let form = asForm();
  for (let n = 0; n < 3; n += 1)
    form = withRowRemoved("pricing", form, "billing.entries", 0);

  assert.equal(form["billing.entries.count"], "1");
  assert.equal(
    withRowRemoved("pricing", form, "billing.entries", 0),
    null,
    "the last row stays",
  );
});

test("a row operation on something that is not a list is refused", () => {
  for (const list of ["heading", "topUp", "nonsense", "", undefined]) {
    const values = {
      ...asForm(),
      [`${list}.count`]: "2",
      [`${list}.0.name`]: "x",
    };

    assert.equal(withRowAdded("pricing", values, list), null, String(list));
    assert.equal(
      withRowRemoved("pricing", values, list, 0),
      null,
      String(list),
    );
    assert.equal(
      withRowMoved("pricing", values, list, 0, "down"),
      null,
      String(list),
    );
  }
});

test("a full list refuses another row", () => {
  let form = asForm();
  for (let n = 0; n < 3; n += 1) form = withRowAdded("pricing", form, "plans");

  assert.equal(
    form["plans.count"],
    "6",
    "six is the ceiling in the description",
  );
  assert.equal(
    withRowAdded("pricing", form, "plans"),
    null,
    "and the seventh is refused",
  );
});

test("every document survives the round trip through a form", () => {
  for (const key of CONTENT_KEYS) {
    const document = contentDefaults()[key];
    const result = contentFromForm(key, formFromDocument(key, document));

    assert.equal(result.ok, true, `${key}: ${result.error}`);
    assert.deepEqual(result.value, document, key);
  }
});
