import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  createRateLimiter,
  createRateLimitStore,
  rateLimit,
} from "../../lib/rate-limit.js";
import { runMigrations } from "../../db/migrations.js";

function memoryDb() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  return db;
}

function clock(start = 1_000_000) {
  let time = start;
  return { now: () => time, advance: (ms) => (time += ms) };
}

test("hits up to the limit are allowed, and the next one is not", () => {
  const limiter = createRateLimiter({
    store: createRateLimitStore(memoryDb()),
    windowMs: 1000,
    max: 3,
    now: clock().now,
  });
  assert.deepEqual(
    [1, 2, 3, 4].map(() => limiter.check("a").allowed),
    [true, true, true, false],
  );
});

test("remaining counts down and never goes negative", () => {
  const limiter = createRateLimiter({
    store: createRateLimitStore(memoryDb()),
    windowMs: 1000,
    max: 2,
    now: clock().now,
  });
  assert.equal(limiter.check("a").remaining, 1);
  assert.equal(limiter.check("a").remaining, 0);
  assert.equal(limiter.check("a").remaining, 0);
});

test("the window resets once it has elapsed", () => {
  const time = clock();
  const limiter = createRateLimiter({
    store: createRateLimitStore(memoryDb()),
    windowMs: 1000,
    max: 1,
    now: time.now,
  });

  assert.equal(limiter.check("a").allowed, true);
  assert.equal(limiter.check("a").allowed, false);

  time.advance(999);
  assert.equal(limiter.check("a").allowed, false, "still inside the window");

  time.advance(2);
  assert.equal(limiter.check("a").allowed, true, "a new window has started");
});

test("callers are counted separately", () => {
  const limiter = createRateLimiter({
    store: createRateLimitStore(memoryDb()),
    windowMs: 1000,
    max: 1,
    now: clock().now,
  });
  assert.equal(limiter.check("a").allowed, true);
  assert.equal(
    limiter.check("b").allowed,
    true,
    "one caller must not exhaust another",
  );
  assert.equal(limiter.check("a").allowed, false);
});

test("the reset time is a whole number of seconds, at least one", () => {
  const time = clock();
  const limiter = createRateLimiter({
    store: createRateLimitStore(memoryDb()),
    windowMs: 5000,
    max: 1,
    now: time.now,
  });
  limiter.check("a");

  assert.equal(limiter.check("a").resetAtSeconds, 5);
  time.advance(4900);
  assert.equal(
    limiter.check("a").resetAtSeconds,
    1,
    "never rounds down to zero",
  );
});

test("expired entries are swept on a schedule, not only on rollover", () => {
  const time = clock();
  const limiter = createRateLimiter({
    store: createRateLimitStore(memoryDb()),
    windowMs: 1000,
    max: 5,
    now: time.now,
  });

  for (let i = 0; i < 100; i += 1) limiter.check(`caller-${i}`);
  assert.equal(limiter.size, 100);

  time.advance(2000);
  limiter.check("someone-new");
  assert.equal(limiter.size, 101, "entries linger until the sweep is due");

  time.advance(60_000);
  limiter.check("someone-else");
  assert.equal(
    limiter.size,
    1,
    "the scheduled sweep dropped every expired window",
  );
});

test("a burst that stops does not pin entries in the map indefinitely", () => {
  const time = clock();
  const limiter = createRateLimiter({
    store: createRateLimitStore(memoryDb()),
    windowMs: 1000,
    max: 5,
    now: time.now,
  });

  for (let i = 0; i < 500; i += 1) limiter.check(`caller-${i}`);
  time.advance(120_000);

  limiter.check("a");
  assert.equal(limiter.size, 1);
});

test("the ceiling can change between requests", () => {
  let max = 2;
  const middleware = rateLimit({
    store: createRateLimitStore(memoryDb()),
    bounds: () => ({ windowMs: 60_000, max }),
    message: "too many",
  });

  const allowed = () => {
    let passed = false;
    middleware(
      { ip: "1.1.1.1" },
      { setHeader() {}, status: () => ({ json() {} }) },
      () => {
        passed = true;
      },
    );
    return passed;
  };

  assert.ok(allowed(), "first");
  assert.ok(allowed(), "second");
  assert.ok(!allowed(), "third exceeds a ceiling of two");

  max = 10;
  assert.ok(
    allowed(),
    "raising the ceiling takes effect without rebuilding the limiter",
  );
});

test("fixed bounds still work, for a limiter with nothing to read", () => {
  const middleware = rateLimit({
    store: createRateLimitStore(memoryDb()),
    bounds: { windowMs: 60_000, max: 1 },
    message: "too many",
  });

  const run = () => {
    let passed = false;
    middleware(
      { ip: "2.2.2.2" },
      { setHeader() {}, status: () => ({ json() {} }) },
      () => {
        passed = true;
      },
    );
    return passed;
  };

  assert.ok(run());
  assert.ok(!run());
});

test("two limiters over one database share their windows", () => {
  const db = memoryDb();
  const store = createRateLimitStore(db);
  try {
    const first = createRateLimiter({ store, windowMs: 60_000, max: 2 });
    const second = createRateLimiter({ store, windowMs: 60_000, max: 2 });

    assert.ok(first.check("1.1.1.1").allowed, "first process, first hit");
    assert.ok(second.check("1.1.1.1").allowed, "second process, second hit");
    assert.ok(
      !first.check("1.1.1.1").allowed,
      "the third exceeds a ceiling of two",
    );
  } finally {
    db.close();
  }
});

test("a window survives the limiter that opened it", () => {
  const db = memoryDb();
  const store = createRateLimitStore(db);
  try {
    createRateLimiter({ store, windowMs: 60_000, max: 1 }).check("2.2.2.2");
    const replacement = createRateLimiter({ store, windowMs: 60_000, max: 1 });

    assert.ok(
      !replacement.check("2.2.2.2").allowed,
      "restarting must not reset someone’s quota",
    );
  } finally {
    db.close();
  }
});

test("counting one key is atomic", () => {
  const db = memoryDb();
  try {
    const limiter = createRateLimiter({
      store: createRateLimitStore(db),
      windowMs: 60_000,
      max: 5,
    });
    const results = Array.from({ length: 20 }, () => limiter.check("3.3.3.3"));

    assert.equal(
      results.filter((result) => result.allowed).length,
      5,
      "exactly the ceiling",
    );
    assert.equal(results.at(-1).remaining, 0);
  } finally {
    db.close();
  }
});

test("a refusal hands the caller the seconds it put in the header", () => {
  const seen = [];
  const headers = {};
  const res = {
    setHeader(name, value) {
      headers[name] = value;
    },
    status: () => ({ json() {}, end() {} }),
  };

  const middleware = rateLimit({
    store: createRateLimitStore(memoryDb()),
    bounds: { windowMs: 60_000, max: 1 },
    message: "too many",
    onRefused: (_req, response, text, resetAtSeconds) => {
      seen.push({ text, resetAtSeconds });
      return response.status(429).end();
    },
  });

  middleware({ ip: "3.3.3.3" }, res, () => {});
  middleware({ ip: "3.3.3.3" }, res, () => {});

  assert.equal(seen.length, 1, "the second call was refused");
  assert.equal(typeof seen[0].resetAtSeconds, "number");
  assert.equal(
    String(seen[0].resetAtSeconds),
    headers["Retry-After"],
    "the same number",
  );
  assert.ok(seen[0].resetAtSeconds > 0 && seen[0].resetAtSeconds <= 60);
});
