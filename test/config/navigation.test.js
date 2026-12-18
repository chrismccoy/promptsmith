import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  NAV_GROUPS,
  NAV_LINKS,
  visibleLinks,
} from "../../config/navigation.js";

test("every link belongs to a declared group", () => {
  const groups = new Set(NAV_GROUPS.map((group) => group.key));
  for (const link of NAV_LINKS) {
    assert.ok(
      groups.has(link.group),
      `${link.key} is in group "${link.group}", which does not exist`,
    );
  }
});

test("every link key is unique, because the active one is found by it", () => {
  const keys = NAV_LINKS.map((link) => link.key);
  assert.equal(new Set(keys).size, keys.length);
});

test("an ordinary user is not shown the admin pages", () => {
  const links = visibleLinks({ role: "user" }, {});
  assert.ok(
    !links.some((link) => link.href.startsWith("/admin")),
    "no door they cannot open",
  );
});

test("an admin is", () => {
  const links = visibleLinks({ role: "admin" }, {});
  assert.ok(links.some((link) => link.href === "/admin"));
});

test("a link with an empty count is shown without a badge, not hidden", () => {
  const [trash] = visibleLinks({ role: "user" }, { trash: 0 }).filter(
    (l) => l.key === "trash",
  );
  assert.ok(trash, "the trash is still reachable when empty");
  assert.equal(trash.badge, null, "it just carries no number");
});

test("a count reaches its link as a badge", () => {
  const [trash] = visibleLinks({ role: "user" }, { trash: 4 }).filter(
    (l) => l.key === "trash",
  );
  assert.equal(trash.badge, 4);
});

test("a signed-out caller is offered nothing", () => {
  assert.deepEqual(
    visibleLinks(null, {}).filter((link) => link.admin),
    [],
  );
});

test("every icon the navigation names exists in the icon map", () => {
  const map = fs.readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../views/partials/icon.ejs",
    ),
    "utf8",
  );
  for (const link of NAV_LINKS) {
    assert.match(
      map,
      new RegExp(`\\b${link.icon}:`),
      `${link.icon} is used but not mapped`,
    );
  }
});

test("the rail offers one way to submit, and does not duplicate the front of the site", () => {
  const links = visibleLinks({ role: "user" }, {});

  assert.ok(links.some((link) => link.key === "submit"));
  assert.ok(
    !links.some((link) => link.href === "/"),
    "the rail does not link to the front page",
  );
});

test("billing is offered only where it can be reached", () => {
  const off = visibleLinks({ role: "user" }, {}).map((link) => link.key);
  const on = visibleLinks({ role: "user" }, {}, { payments: true }).map(
    (link) => link.key,
  );

  assert.ok(!off.includes("billing"));
  assert.ok(on.includes("billing"));
});

test("every rail link is a dashboard path, never a public one", () => {
  for (const link of NAV_LINKS) {
    assert.match(
      link.href,
      /^\/(dashboard|submit|account|history|prompts|trash|admin)/,
      `${link.key} points at ${link.href}, which is not a dashboard path`,
    );
  }
});

test("refunds is an administrator link, and only where the routes are mounted", () => {
  const forMember = visibleLinks({ role: "user" }, {}, { payments: true }).map(
    (link) => link.key,
  );
  const forAdmin = visibleLinks({ role: "admin" }, {}, { payments: true }).map(
    (link) => link.key,
  );
  const noKeys = visibleLinks({ role: "admin" }, {}).map((link) => link.key);

  assert.ok(!forMember.includes("refunds"));
  assert.ok(forAdmin.includes("refunds"));
  assert.ok(
    !noKeys.includes("refunds"),
    "a link to a router that is not mounted",
  );
});

test("the refunds link badges what is waiting", () => {
  const [refunds] = visibleLinks(
    { role: "admin" },
    { refunds: 3 },
    { payments: true },
  ).filter((link) => link.key === "refunds");

  assert.equal(refunds.badge, 3);
});
