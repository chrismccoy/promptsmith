import test from "node:test";
import assert from "node:assert/strict";
import { mayRead, mayInspect } from "../../domain/ownership.js";

const ADMIN = { id: 1, role: "admin" };
const MEMBER = { id: 2, role: "user" };

test("reading is for the owner, and for an administrator", () => {
  assert.equal(mayRead(MEMBER, 2), true, "your own");
  assert.equal(mayRead(MEMBER, 3), false, "not somebody else’s");
  assert.equal(
    mayRead(ADMIN, 2),
    true,
    "a review is a record, and administrators read records",
  );
});

test("a missing owner is false, not a throw: the caller answers 404 either way", () => {
  for (const owner of [null, undefined]) {
    assert.equal(mayRead(MEMBER, owner), false);
    assert.equal(mayInspect(MEMBER, owner, []), false);
  }
  assert.equal(mayRead(null, 2), false, "and nobody reads anything");
});

test("inspecting needs a grant naming that owner, and expiry is not its business", () => {
  assert.equal(mayInspect(ADMIN, 2, [{ subject_user_id: 2 }]), true);
  assert.equal(
    mayInspect(ADMIN, 3, [{ subject_user_id: 2 }]),
    false,
    "a grant is not a skeleton key",
  );
  assert.equal(mayInspect(ADMIN, 2, []), false, "no grant, no reading");
  assert.equal(
    mayInspect(MEMBER, 3, [{ subject_user_id: 3 }]),
    false,
    "a member holds no grants",
  );
  assert.equal(mayInspect(null, 2, [{ subject_user_id: 2 }]), false);
});

test("owning something still needs no grant", () => {
  assert.equal(mayInspect(MEMBER, 2, []), true, "your own is yours");
});

test("the two rules answer differently, which is the whole point", () => {
  assert.equal(mayRead(ADMIN, 2), true);
  assert.equal(mayInspect(ADMIN, 2, []), false);
});
