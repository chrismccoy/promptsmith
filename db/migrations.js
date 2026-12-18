import { CONSOLE_LOGGER } from "../lib/logger.js";

export const SCHEMA_VERSION = 11;

export const BASELINE_VERSION = 10;

const CREATE_ACCOUNTS = `
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL,
    verified_at   DATETIME,
    -- An account can be a Stripe customer before it has any subscription: a
    -- one-time credit purchase creates one too. Null until it does.
    stripe_customer_id TEXT,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS credit_ledger (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    delta         INTEGER NOT NULL,
    reason        TEXT NOT NULL,
    evaluation_id INTEGER REFERENCES evaluations(id) ON DELETE SET NULL,
    -- Why a balance was corrected; null for every row that is not a correction.
    note          TEXT,
    -- On a 'refund' row, the charge it reverses. Unique (see idx_ledger_refund_of) so a
    -- charge can be refunded once.
    refund_of     INTEGER REFERENCES credit_ledger(id) ON DELETE SET NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
`;

const CREATE_PROMPTS = `
  CREATE TABLE IF NOT EXISTS prompts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Opaque, like a review's. An integer in a URL says how many exist and
    -- invites the next to be guessed.
    public_id  TEXT NOT NULL UNIQUE,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    body       TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_prompts_user ON prompts (user_id);
`;

const CREATE_EVALUATIONS = `
  CREATE TABLE IF NOT EXISTS evaluations (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    -- What a permalink is built from. The integer above stays the key: it orders
    -- the listings, ties the dimensions and the ledger to their review, and gives
    -- the revision walk its oldest-first ordering. This is the half the world
    -- sees, and it is random so that an id cannot be guessed or counted.
    public_id         TEXT NOT NULL UNIQUE,
    user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    prompt            TEXT NOT NULL,
    overall_score     REAL NOT NULL,
    grade             TEXT NOT NULL,
    tier              TEXT NOT NULL,
    summary           TEXT NOT NULL,
    strengths         TEXT NOT NULL DEFAULT '[]',
    risks             TEXT NOT NULL DEFAULT '[]',
    top_improvement   TEXT NOT NULL DEFAULT '{}',
    structural_risks  TEXT NOT NULL DEFAULT '[]',
    share_token       TEXT UNIQUE,
    shared_at         DATETIME,
    model             TEXT,
    prompt_tokens     INTEGER,
    completion_tokens INTEGER,
    created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
    -- Set when an analysis is moved to the trash; null is the ordinary state.
    deleted_at        DATETIME,
    -- The review this one is a revision of. ON DELETE SET NULL, so purging a
    -- version leaves its child as the head of its own chain rather than
    -- destroying reviews the user paid for.
    parent_id         INTEGER REFERENCES evaluations(id) ON DELETE SET NULL,
    -- The saved prompt this submission came from, when it came from one. Set
    -- because the user picked it, never inferred from the text. ON DELETE SET
    -- NULL: deleting a saved prompt must not destroy a review made from it.
    prompt_id         INTEGER REFERENCES prompts(id) ON DELETE SET NULL
  );
`;

const CREATE_DIMENSIONS = `
  CREATE TABLE IF NOT EXISTS evaluation_dimensions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    evaluation_id  INTEGER NOT NULL,
    dimension_key  TEXT NOT NULL,
    dimension_name TEXT NOT NULL,
    score          REAL NOT NULL,
    level          TEXT NOT NULL,
    evidence       TEXT NOT NULL,
    explanation    TEXT NOT NULL,
    improvement    TEXT NOT NULL,
    FOREIGN KEY (evaluation_id) REFERENCES evaluations(id) ON DELETE CASCADE
  );
`;

const INDEXES = `
  CREATE INDEX IF NOT EXISTS idx_dimensions_evaluation
    ON evaluation_dimensions (evaluation_id);

  CREATE INDEX IF NOT EXISTS idx_evaluations_created_at
    ON evaluations (created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_evaluations_deleted
    ON evaluations (deleted_at);

  CREATE INDEX IF NOT EXISTS idx_evaluations_parent
    ON evaluations (parent_id);
`;

const ACCOUNT_INDEXES = `
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
  CREATE INDEX IF NOT EXISTS idx_ledger_user ON credit_ledger (user_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_refund_of ON credit_ledger (refund_of)
    WHERE refund_of IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_evaluations_user ON evaluations (user_id);
`;

const CREATE_PASSWORD_TOKENS = `
  CREATE TABLE IF NOT EXISTS password_tokens (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at    DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_password_tokens_user ON password_tokens (user_id);
`;

const CREATE_RATE_LIMITS = `
  CREATE TABLE IF NOT EXISTS rate_limit_windows (
    key        TEXT PRIMARY KEY,
    count      INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_rate_limit_expires ON rate_limit_windows (expires_at);
`;

const CREATE_GIFT_CODES = `
  CREATE TABLE IF NOT EXISTS gift_codes (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Uppercased and trimmed before it gets here. A code is meant to be said
    -- out loud, which is why it is not opaque like every other identifier.
    code            TEXT NOT NULL UNIQUE,
    -- 'credits' today. A second kind - months of a plan - is a value here and a
    -- branch at redemption, rather than a migration against live data.
    grant_kind      TEXT NOT NULL,
    grant_amount    INTEGER NOT NULL,
    -- Null means unlimited accounts. Never unlimited redemptions per account.
    max_redemptions INTEGER,
    expires_at      DATETIME,
    -- A timestamp rather than a boolean: "off" and "off since Tuesday" cost the
    -- same to store and one of them answers more questions.
    disabled_at     DATETIME,
    created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS gift_redemptions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    gift_code_id INTEGER NOT NULL REFERENCES gift_codes(id) ON DELETE CASCADE,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ledger_id    INTEGER REFERENCES credit_ledger(id) ON DELETE SET NULL,
    redeemed_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (gift_code_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_gift_redemptions_code ON gift_redemptions (gift_code_id);
  CREATE INDEX IF NOT EXISTS idx_gift_redemptions_user ON gift_redemptions (user_id);
`;

const CREATE_SUBMISSIONS = `
  CREATE TABLE IF NOT EXISTS submissions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    public_id      TEXT    NOT NULL UNIQUE,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    prompt         TEXT    NOT NULL,
    -- Which library entry it came from, if any. SET NULL rather than CASCADE:
    -- deleting a saved prompt leaves the reviews made from it alone.
    prompt_id      INTEGER REFERENCES prompts(id) ON DELETE SET NULL,
    parent_id      INTEGER REFERENCES evaluations(id) ON DELETE SET NULL,
    state          TEXT    NOT NULL CHECK (state IN ('pending','running','done','failed')),
    ledger_id      INTEGER REFERENCES credit_ledger(id) ON DELETE SET NULL,
    evaluation_id  INTEGER REFERENCES evaluations(id) ON DELETE CASCADE,
    failure        TEXT,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
    started_at     TEXT,
    finished_at    TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_submissions_user  ON submissions(user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_submissions_state ON submissions(state);
`;

const CREATE_INVESTIGATIONS = `
  CREATE TABLE IF NOT EXISTS investigations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    public_id       TEXT    NOT NULL UNIQUE,
    subject_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- SET NULL rather than CASCADE: deleting an administrator must not erase
    -- the fact that an account was investigated.
    opened_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
    category        TEXT    NOT NULL CHECK (category IN ('reported','flagged','support','legal')),
    -- Written for the operator's record and never rendered to the subject; see
    -- domain/investigations.js for why one field cannot serve both.
    note            TEXT    NOT NULL,
    opened_at       TEXT    NOT NULL DEFAULT (datetime('now')),
    expires_at      TEXT    NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_investigations_subject ON investigations(subject_user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_investigations_open    ON investigations(subject_user_id, expires_at);
`;

const CREATE_HELD_PROMPTS = `
  CREATE TABLE IF NOT EXISTS held_prompts (
    token      TEXT PRIMARY KEY,
    prompt     TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_held_prompts_expiry ON held_prompts(expires_at);
`;

const CREATE_CONTENT = `
  CREATE TABLE IF NOT EXISTS content_blocks (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS content_revisions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    key        TEXT NOT NULL,
    value      TEXT NOT NULL,
    note       TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE INDEX IF NOT EXISTS idx_content_revisions_key ON content_revisions(key, id DESC);
`;

const CREATE_BILLING = `
  CREATE TABLE IF NOT EXISTS subscriptions (
    id                     INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id                INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id                TEXT NOT NULL,
    cents                  INTEGER NOT NULL,
    cadence                TEXT NOT NULL,
    credits                INTEGER NOT NULL,
    stripe_subscription_id TEXT NOT NULL UNIQUE,
    status                 TEXT NOT NULL,
    current_period_end     DATETIME,
    -- Stripe's own flag, mirrored so the account page renders without an API
    -- call on every load.
    cancel_at_period_end   INTEGER NOT NULL DEFAULT 0,
    -- A downgrade agreed now and applied at the period boundary. Unused until
    -- plan switching exists; the column is here because adding it later means
    -- rewriting this table.
    pending_plan_id        TEXT,
    created_at             DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at             DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions (user_id);

  CREATE TABLE IF NOT EXISTS payments (
    id                       INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id                  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subscription_id          INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
    -- 'subscription' or 'top_up'. A value rather than two tables: the account
    -- page lists them together and a refund treats them alike.
    kind                     TEXT NOT NULL,
    stripe_invoice_id        TEXT UNIQUE,
    stripe_payment_intent_id TEXT UNIQUE,
    cents                    INTEGER NOT NULL,
    -- What this payment granted, so a refund knows what to take back without
    -- recomputing it from a document that may since have moved.
    credits                  INTEGER NOT NULL,
    refunded_cents           INTEGER NOT NULL DEFAULT 0,
    created_at               DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_payments_user ON payments (user_id);

  -- A member asking for money back, and the decision somebody made about it.
  --
  -- A row rather than a status on the payment: a request has a reason, a
  -- decision, a note and a name against it, and none of those belong on a
  -- record of what was charged. Both decisions carry decided_by, because a
  -- refund with nobody's name on it is an accounting question that cannot be
  -- answered later.
  CREATE TABLE IF NOT EXISTS refund_requests (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    payment_id       INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
    reason           TEXT NOT NULL,
    -- 'pending', 'approved', 'declined'.
    status           TEXT NOT NULL DEFAULT 'pending',
    decision_note    TEXT,
    -- SET NULL rather than CASCADE: deleting an administrator must not erase
    -- the fact that a refund was decided.
    decided_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
    decided_at       DATETIME,
    stripe_refund_id TEXT,
    created_at       DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_refund_requests_status ON refund_requests (status);

  CREATE TABLE IF NOT EXISTS webhook_events (
    stripe_event_id TEXT PRIMARY KEY,
    type            TEXT NOT NULL,
    received_at     DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`;

const CREATE_SCHEMA =
  CREATE_ACCOUNTS +
  CREATE_PROMPTS +
  CREATE_EVALUATIONS +
  CREATE_DIMENSIONS +
  INDEXES +
  ACCOUNT_INDEXES +
  CREATE_RATE_LIMITS +
  CREATE_PASSWORD_TOKENS +
  CREATE_GIFT_CODES +
  CREATE_SUBMISSIONS +
  CREATE_INVESTIGATIONS +
  CREATE_HELD_PROMPTS +
  CREATE_CONTENT +
  CREATE_BILLING;

const LEDGER_REFUND_LINK_V11 = `
  ALTER TABLE credit_ledger
    ADD COLUMN refund_of INTEGER REFERENCES credit_ledger(id) ON DELETE SET NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_refund_of ON credit_ledger (refund_of)
    WHERE refund_of IS NOT NULL;
`;

export const MIGRATIONS = [
  {
    version: 11,
    up(db) {
      db.exec(LEDGER_REFUND_LINK_V11);
    },
  },
];

function isFreshDatabase(db) {
  const table = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'evaluations'",
    )
    .get();
  return !table;
}

export function runMigrations(db, logger = CONSOLE_LOGGER) {
  if (isFreshDatabase(db)) {
    db.transaction(() => {
      db.exec(CREATE_SCHEMA);
      db.pragma(`user_version = ${SCHEMA_VERSION}`);
    })();
    return SCHEMA_VERSION;
  }

  let version = Number(db.pragma("user_version", { simple: true })) || 0;
  if (version < BASELINE_VERSION) return version;
  for (const migration of MIGRATIONS) {
    if (migration.version <= version) continue;
    db.transaction(() => {
      migration.up(db, logger);
      db.pragma(`user_version = ${migration.version}`);
    })();
    version = migration.version;
  }
  return version;
}
