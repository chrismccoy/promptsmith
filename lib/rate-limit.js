const SWEEP_INTERVAL_MS = 60_000;

function boundsOf(bounds) {
  return typeof bounds === "function" ? bounds() : bounds;
}

export function createRateLimitStore(db) {
  const selectWindow = db.prepare(
    "SELECT count, expires_at FROM rate_limit_windows WHERE key = ?",
  );
  const openWindow = db.prepare(
    "INSERT INTO rate_limit_windows (key, count, expires_at) VALUES (?, 1, ?) " +
      "ON CONFLICT(key) DO UPDATE SET count = 1, expires_at = excluded.expires_at",
  );
  const bumpWindow = db.prepare(
    "UPDATE rate_limit_windows SET count = count + 1 WHERE key = ? RETURNING count",
  );

  const countHit = db.transaction((key, currentTime, windowSize) => {
    const existing = selectWindow.get(key);
    if (!existing || existing.expires_at <= currentTime) {
      openWindow.run(key, currentTime + windowSize);
      return { count: 1, expiresAt: currentTime + windowSize };
    }
    return { count: bumpWindow.get(key).count, expiresAt: existing.expires_at };
  });

  return {
    countHit,
    sweepExpired: db.prepare(
      "DELETE FROM rate_limit_windows WHERE expires_at <= ?",
    ),
    clearAll: db.prepare("DELETE FROM rate_limit_windows"),
    clearKey: db.prepare("DELETE FROM rate_limit_windows WHERE key = ?"),
    countRows: db.prepare("SELECT count(*) AS n FROM rate_limit_windows"),
  };
}

export function createRateLimiter({ store, windowMs, max, now = Date.now }) {
  const { countHit, sweepExpired, clearAll, clearKey, countRows } = store;

  let lastSweep = now();

  function check(key, bounds = {}) {
    const windowSize = bounds.windowMs ?? windowMs;
    const ceiling = bounds.max ?? max;
    const currentTime = now();

    if (currentTime - lastSweep >= SWEEP_INTERVAL_MS) {
      sweepExpired.run(currentTime);
      lastSweep = currentTime;
    }

    const { count, expiresAt } = countHit.immediate(
      key,
      currentTime,
      windowSize,
    );
    const resetAtSeconds = Math.max(
      1,
      Math.ceil((expiresAt - currentTime) / 1000),
    );

    return {
      allowed: count <= ceiling,
      limit: ceiling,
      remaining: Math.max(0, ceiling - count),
      resetAtSeconds,
    };
  }

  function reset(key) {
    if (key === undefined) clearAll.run();
    else clearKey.run(key);
  }

  return {
    check,
    reset,
    get size() {
      return countRows.get().n;
    },
  };
}

export function rateLimit({
  store,
  bounds,
  now,
  message,
  key = (req) => req.ip ?? "unknown",
  onRefused = (_req, res, text) => res.status(429).json({ error: text }),
}) {
  const fixed = boundsOf(bounds);
  const limiter = createRateLimiter({
    store,
    windowMs: fixed.windowMs,
    max: fixed.max,
    now,
  });

  return (req, res, next) => {
    const { windowMs, max } = boundsOf(bounds);
    const { allowed, limit, remaining, resetAtSeconds } = limiter.check(
      key(req),
      { windowMs, max },
    );
    res.setHeader("RateLimit-Limit", String(limit));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(resetAtSeconds));

    if (allowed) return next();

    res.setHeader("Retry-After", String(resetAtSeconds));
    return onRefused(req, res, message, resetAtSeconds);
  };
}
