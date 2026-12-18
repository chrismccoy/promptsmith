import { GENERIC_MESSAGE } from "../lib/errors.js";

const DEFAULT_MAX_CONCURRENT = 2;

export function createSubmissionService({
  db,
  submissions,
  credits,
  service,
  settings,
  logger,
  notify = null,
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
}) {
  let looping = false;
  let inFlight = 0;

  const reserveAndRecord = db.transaction(
    ({ userId, prompt, promptId, parentId }) => {
      const ledgerId = credits.reserve(userId);
      return submissions.create({
        userId,
        prompt,
        promptId,
        parentId,
        ledgerId,
      });
    },
  );

  const finish = db.transaction((row, evaluationId) => {
    if (!submissions.markDone(row.id, evaluationId)) return false;
    if (row.ledger_id !== null) credits.settle(row.ledger_id, evaluationId);
    return true;
  });

  const abandon = db.transaction((row, failure) => {
    if (!submissions.markFailed(row.id, failure)) return false;
    if (row.ledger_id !== null) credits.refund(row.user_id, row.ledger_id);
    return true;
  });

  const recoverAll = db.transaction(() => {
    const rows = submissions.interrupted();
    for (const row of rows) {
      if (row.ledger_id !== null) credits.refund(row.user_id, row.ledger_id);
    }
    return rows.length;
  });

  function submit({ userId, prompt, promptId = null, parentId = null }) {
    try {
      const { publicId } = reserveAndRecord({
        userId,
        prompt,
        promptId,
        parentId,
      });
      return { ok: true, publicId };
    } catch (failure) {
      if (failure.name === "InsufficientCreditsError")
        return { ok: false, reason: "insufficient" };
      throw failure;
    }
  }

  async function tell(send, ...args) {
    if (!send) return;
    try {
      await send(...args);
    } catch (failure) {
      logger.warn(`A submission notification failed: ${failure.message}`);
    }
  }

  async function analyse(row) {
    let evaluation;
    try {
      evaluation = await service.createEvaluation(row.prompt, row.user_id, {
        model: settings.get("openai_model"),
        parentId: row.parent_id,
        promptId: row.prompt_id,
      });
    } catch (failure) {
      abandon(row, failure.publicMessage ?? GENERIC_MESSAGE);
      logger.warn(`Submission ${row.public_id} failed: ${failure.message}`);
      await tell(notify?.analysisFailed, row.user_id, { prompt: row.prompt });
      return;
    }

    let finished;
    try {
      finished = finish(row, evaluation.id);
    } catch (failure) {
      logger.error(
        `Submission ${row.public_id} was evaluated but not recorded:`,
        failure,
      );
      return;
    }
    if (!finished) {
      logger.warn(
        `Submission ${row.public_id} finished after it was already closed.`,
      );
      return;
    }

    await tell(notify?.analysisReady, row.user_id, {
      prompt: row.prompt,
      score: evaluation.overall.score,
      publicId: evaluation.public_id,
    });
  }

  async function run() {
    if (looping) return;
    looping = true;
    try {
      for (;;) {
        const rows = submissions.claimNext(maxConcurrent - inFlight);
        if (rows.length === 0) return;

        inFlight += rows.length;
        try {
          await Promise.all(rows.map((row) => analyse(row)));
        } finally {
          inFlight -= rows.length;
        }
      }
    } catch (failure) {
      logger.error("The submission queue stopped on an error:", failure);
    } finally {
      looping = false;
    }
  }

  function recover() {
    return recoverAll();
  }

  return { submit, run, recover };
}
