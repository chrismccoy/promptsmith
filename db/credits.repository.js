import { DatabaseError } from "../lib/errors.js";
import { guard } from "./guard.js";
import {
  CREDIT_REASONS,
  ANALYSIS_COST,
  InsufficientCreditsError,
} from "../domain/credits.js";

const SELECT_BALANCE = `
  SELECT COALESCE(SUM(delta), 0) AS balance FROM credit_ledger WHERE user_id = ?
`;

const INSERT_ENTRY = `
  INSERT INTO credit_ledger (user_id, delta, reason, evaluation_id, note, refund_of)
  VALUES (@user_id, @delta, @reason, @evaluation_id, @note, @refund_of)
`;

const SELECT_REFUND_OF = "SELECT id FROM credit_ledger WHERE refund_of = ?";

const SELECT_SITE_LEDGER = `
  SELECT
    COALESCE(SUM(CASE WHEN delta > 0 THEN delta END), 0)             AS issued,
    COALESCE(-SUM(CASE WHEN reason = 'analysis' THEN delta END), 0)  AS spent,
    COALESCE(SUM(delta), 0)                                          AS outstanding,
    COUNT(CASE WHEN reason = 'analysis' THEN 1 END)                  AS submitted
  FROM credit_ledger
`;

const ATTACH_EVALUATION =
  "UPDATE credit_ledger SET evaluation_id = ? WHERE id = ?";

const SELECT_LEDGER_TOTALS_FOR = `
  SELECT
    COUNT(*)                                                         AS rows,
    COALESCE(SUM(delta), 0)                                          AS balance,
    COALESCE(SUM(CASE WHEN delta > 0 THEN delta END), 0)             AS granted,
    COALESCE(-SUM(CASE WHEN reason = 'analysis' THEN delta END), 0)  AS used,
    COUNT(CASE WHEN reason = 'analysis' THEN 1 END)                  AS submitted
  FROM credit_ledger
  WHERE user_id = ?
`;

const SELECT_LEDGER_TOTALS = `
  SELECT
    user_id,
    COALESCE(SUM(delta), 0)                                          AS balance,
    COALESCE(SUM(CASE WHEN delta > 0 THEN delta END), 0)             AS granted,
    COALESCE(-SUM(CASE WHEN reason = 'analysis' THEN delta END), 0)  AS used,
    COUNT(CASE WHEN reason = 'analysis' THEN 1 END)                  AS submitted
  FROM credit_ledger
  GROUP BY user_id
`;

const SELECT_ENTRY = `
  SELECT id, delta, reason, evaluation_id, note, created_at
  FROM credit_ledger
  WHERE id = ? AND user_id = ?
`;

const SELECT_ENTRIES = `
  SELECT id, delta, reason, evaluation_id, note, created_at
  FROM credit_ledger
  WHERE user_id = ?
  ORDER BY id
`;

export function createCreditsRepository(db) {
  const selectBalance = db.prepare(SELECT_BALANCE);
  const insertEntry = db.prepare(INSERT_ENTRY);
  const selectSiteLedger = db.prepare(SELECT_SITE_LEDGER);
  const attachEvaluation = db.prepare(ATTACH_EVALUATION);
  const selectLedgerTotals = db.prepare(SELECT_LEDGER_TOTALS);
  const selectEntry = db.prepare(SELECT_ENTRY);
  const selectEntries = db.prepare(SELECT_ENTRIES);
  const selectRefundOf = db.prepare(SELECT_REFUND_OF);
  const selectLedgerTotalsFor = db.prepare(SELECT_LEDGER_TOTALS_FOR);

  function write(
    userId,
    delta,
    reason,
    evaluationId = null,
    note = null,
    refundOf = null,
  ) {
    if (!CREDIT_REASONS.includes(reason)) {
      throw new DatabaseError(`unknown ledger reason: ${reason}`);
    }
    return Number(
      insertEntry.run({
        user_id: userId,
        delta,
        reason,
        evaluation_id: evaluationId,
        note,
        refund_of: refundOf,
      }).lastInsertRowid,
    );
  }

  const balance = guard(
    "read credit balance",
    (userId) => selectBalance.get(userId).balance,
  );

  const spend = db.transaction((userId, cost, reason) => {
    if (selectBalance.get(userId).balance < cost) {
      throw new InsufficientCreditsError(
        `user ${userId} cannot pay ${cost} credit(s)`,
      );
    }
    return write(userId, -cost, reason);
  });

  const reserve = guard(
    "reserve a credit",
    (userId, { cost = ANALYSIS_COST, reason = "analysis" } = {}) =>
      spend.immediate(userId, cost, reason),
    {
      passThrough: [InsufficientCreditsError],
    },
  );

  const refundCharge = db.transaction((userId, entryId) => {
    const debit = selectEntry.get(entryId, userId);
    if (!debit)
      throw new DatabaseError(`no ledger entry ${entryId} for user ${userId}`);
    if (debit.reason !== "analysis" || debit.delta >= 0) {
      throw new DatabaseError(
        `ledger entry ${entryId} is not an analysis charge`,
      );
    }

    const existing = selectRefundOf.get(entryId);
    if (existing) return existing.id;

    return write(
      userId,
      -debit.delta,
      "refund",
      debit.evaluation_id,
      null,
      entryId,
    );
  });

  const refund = guard("refund credit", (userId, entryId) =>
    refundCharge(userId, entryId),
  );

  const settle = guard(
    (entryId) => `settle credit ${entryId}`,
    (entryId, evaluationId) =>
      attachEvaluation.run(evaluationId, entryId).changes > 0,
  );

  const applyAdjustment = db.transaction((userId, delta, note) => {
    if (delta === 0)
      throw new DatabaseError("an adjustment of zero changes nothing");

    const after = selectBalance.get(userId).balance + delta;
    if (after < 0) {
      throw new DatabaseError(
        `an adjustment of ${delta} would take the balance below zero`,
      );
    }
    return write(userId, delta, "admin_adjust", null, note);
  });

  const adjust = guard("adjust credits", (userId, delta, note = null) =>
    applyAdjustment.immediate(userId, delta, note),
  );

  const grant = guard("grant credits", (userId, amount, reason) => {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new DatabaseError(
        `a grant must be a positive whole number, got ${amount}`,
      );
    }
    return write(userId, amount, reason);
  });

  const clawback = guard(
    "claw back credits",
    (userId, amount, reason, note = null) => {
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw new DatabaseError(
          `a clawback must be a positive whole number, got ${amount}`,
        );
      }
      return write(userId, -amount, reason, null, note);
    },
  );

  const ledgerTotals = guard(
    "read ledger totals",
    () =>
      new Map(
        selectLedgerTotals.all().map((row) => [
          row.user_id,
          {
            balance: row.balance,
            granted: row.granted,
            used: row.used,
            submitted: row.submitted,
          },
        ]),
      ),
  );

  const ledgerTotalsFor = guard("read ledger totals", (userId) => {
    const row = selectLedgerTotalsFor.get(userId);
    if (row.rows === 0) return undefined;
    return {
      balance: row.balance,
      granted: row.granted,
      used: row.used,
      submitted: row.submitted,
    };
  });

  function balances() {
    return new Map(
      [...ledgerTotals()].map(([userId, totals]) => [userId, totals.balance]),
    );
  }

  const ledgerSiteTotals = guard("read ledger site totals", () =>
    selectSiteLedger.get(),
  );

  const listEntries = guard("read credit history", (userId) =>
    selectEntries.all(userId),
  );

  return {
    balance,
    reserve,
    refund,
    settle,
    grant,
    adjust,
    clawback,
    balances,
    ledgerTotals,
    ledgerTotalsFor,
    ledgerSiteTotals,
    listEntries,
  };
}
