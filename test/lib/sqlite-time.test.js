import test from "node:test";
import assert from "node:assert/strict";
import { toSqliteDatetime } from "../../lib/sqlite-time.js";

test("a moment becomes what a datetime column holds", () => {
  assert.equal(
    toSqliteDatetime(new Date("2026-09-09T14:35:07.412Z")),
    "2026-09-09 14:35:07",
  );
});

test("it is UTC wherever the process is", () => {
  const at = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));

  assert.equal(toSqliteDatetime(at), "2026-01-02 03:04:05");
});

test("it sorts as a string, which is how the queries use it", () => {
  const earlier = toSqliteDatetime(new Date("2026-09-09T00:00:00Z"));
  const later = toSqliteDatetime(new Date("2026-09-09T00:00:01Z"));

  assert.ok(earlier < later);
});
