import { Router } from "express";
import { clientConfig } from "../domain/client-config.js";
import {
  evaluationResponseSchema,
  storedEvaluationSchema,
  evaluationListResponseSchema,
} from "../domain/contract.js";
import { ContractError, toPublicError } from "../lib/errors.js";
import { rateLimit } from "../lib/rate-limit.js";
import { toMarkdown } from "../lib/markdown.js";
import {
  validatePromptBody,
  parseSlug,
  parseLimit,
  publicOrigin,
} from "./parse.js";
import { ownedId } from "./owned.js";
import { requireUser, notFound } from "./guards.js";
import { CONSOLE_LOGGER } from "../lib/logger.js";
import { mayRead } from "../domain/ownership.js";
import { BOTH_ORIGINS } from "../domain/submissions.js";

const BUSY_MESSAGE =
  "Too many analyses from this address. Please try again in a moment.";

function route(label, handler, logger) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (err) {
      const { status, message } = toPublicError(err);
      if (status >= 500) {
        logger.error(`[${label}] failed:`, err);
      } else {
        logger.warn(
          `[${label}] refused with ${status}: ${err?.message ?? message}`,
        );
      }
      res.status(status).json({ error: message });
    }
  };
}

function sendChecked(res, schema, payload, label) {
  return res.status(200).json(checkedPayload(schema, payload, label));
}

function checkedPayload(schema, payload, label) {
  const checked = schema.safeParse(payload);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw new ContractError(
      `${label} violates the response contract at ${issue?.path?.join(".") || "(root)"}: ${issue?.message}`,
    );
  }
  return checked.data;
}

export function createEvaluationRouter({
  service,
  repository,
  prompts,
  credits,
  settings,
  rateLimits,
  config,
  logger = CONSOLE_LOGGER,
}) {
  const logged = (label, handler) => route(label, handler, logger);

  const router = Router();
  const { limits } = config;

  function currentLimits() {
    return { ...limits, maxPromptChars: settings.get("max_prompt_chars") };
  }

  const limitAnalyses = rateLimit({
    store: rateLimits,
    bounds: () => {
      const all = settings.all();
      return { windowMs: all.rate_limit_window_ms, max: all.rate_limit_max };
    },
    message: BUSY_MESSAGE,
  });

  router.post(
    "/evaluate",
    requireUser({ api: true }),
    limitAnalyses,
    logged("POST /api/evaluate", async (req, res) => {
      const checked = validatePromptBody(req.body, currentLimits());
      if (!checked.ok) return res.status(400).json({ error: checked.error });

      if (req.body?.parent_id != null && req.body?.prompt_id != null) {
        return res.status(400).json({ error: BOTH_ORIGINS });
      }

      let parentId = null;
      if (req.body?.parent_id != null) {
        parentId = ownedId(req.body.parent_id, {
          resolve: repository.findIdByPublicId,
          ownerOf: repository.findOwnerId,
          allows: (ownerId) => ownerId === req.user.id,
        });
        if (parentId === null) return missing(res);
      }

      let promptId = null;
      if (req.body?.prompt_id != null) {
        promptId = ownedId(req.body.prompt_id, {
          resolve: prompts.findIdByPublicId,
          ownerOf: prompts.ownerOf,
          allows: (ownerId) => ownerId === req.user.id,
        });
        if (promptId === null) return missingPrompt(res);
      }

      const entryId = credits.reserve(req.user.id);

      let evaluation;
      try {
        evaluation = await service.createEvaluation(
          checked.value,
          req.user.id,
          {
            model: settings.get("openai_model"),
            parentId,
            promptId,
          },
        );
      } catch (failure) {
        credits.refund(req.user.id, entryId);
        throw failure;
      }

      try {
        credits.settle(entryId, evaluation.id);
      } catch (failure) {
        logger.error(
          `[api] evaluation ${evaluation.id} stored, but its credit was not linked:`,
          failure,
        );
      }

      const { id: _key, ...published } = evaluation;
      return sendChecked(
        res,
        evaluationResponseSchema,
        published,
        `new evaluation ${evaluation.id}`,
      );
    }),
  );

  router.get(
    "/evaluations",
    requireUser({ api: true }),
    logged("GET /api/evaluations", async (req, res) => {
      const limit = parseLimit(req.query.limit);
      if (limit === null) {
        return res
          .status(400)
          .json({ error: 'Query "limit" must be a positive whole number.' });
      }

      const rows = repository.listEvaluations({
        limit,
        userId: req.user.role === "admin" ? null : req.user.id,
      });

      const evaluations = rows.map(({ id: _key, ...summary }) => summary);
      return sendChecked(
        res,
        evaluationListResponseSchema,
        { evaluations },
        "the evaluation listing",
      );
    }),
  );

  function withEvaluation(req, res, next) {
    const id = ownedId(req.params.id, {
      resolve: repository.findIdByPublicId,
      ownerOf: repository.findOwnerId,
      allows: (ownerId) => mayRead(req.user, ownerId),
    });
    if (id === null) return missing(res);

    req.evaluationId = id;
    req.evaluationPublicId = parseSlug(req.params.id);
    return next();
  }

  function missing(res) {
    return notFound(res, {
      api: true,
      message: "No analysis was found with that id.",
    });
  }

  function missingPrompt(res) {
    return notFound(res, {
      api: true,
      message: "No saved prompt was found with that id.",
    });
  }

  router.post(
    "/evaluations/:id/share",
    requireUser({ api: true }),
    withEvaluation,
    logged("POST /api/evaluations/:id/share", async (req, res) => {
      const { evaluationId: id } = req;
      const token = repository.shareEvaluation(id);
      if (!token) return missing(res);
      return res
        .status(200)
        .json({ url: `${publicOrigin(req, config)}/s/${token}` });
    }),
  );

  router.delete(
    "/evaluations/:id/share",
    requireUser({ api: true }),
    withEvaluation,
    logged("DELETE /api/evaluations/:id/share", async (req, res) => {
      repository.unshareEvaluation(req.evaluationId);
      return res.status(200).json({ shared: false });
    }),
  );

  function sendDownload(res, id, extension, contentType, body) {
    res.setHeader("Content-Type", `${contentType}; charset=utf-8`);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="promptsmith-${id}.${extension}"`,
    );
    return res.status(200).send(body);
  }

  router.get(
    "/evaluations/:id.json",
    requireUser({ api: true }),
    withEvaluation,
    logged("GET /api/evaluations/:id.json", async (req, res) => {
      const { evaluationId: id, evaluationPublicId: slug } = req;
      const evaluation = repository.findEvaluation(id);
      if (!evaluation) return missing(res);
      const checked = checkedPayload(
        storedEvaluationSchema,
        evaluation,
        `evaluation ${id}`,
      );
      return sendDownload(
        res,
        slug,
        "json",
        "application/json",
        JSON.stringify(checked, null, 2),
      );
    }),
  );

  router.get(
    "/evaluations/:id.md",
    requireUser({ api: true }),
    withEvaluation,
    logged("GET /api/evaluations/:id.md", async (req, res) => {
      const { evaluationId: id, evaluationPublicId: slug } = req;
      const evaluation = repository.findEvaluation(id);
      if (!evaluation) return missing(res);
      return sendDownload(
        res,
        slug,
        "md",
        "text/markdown",
        toMarkdown(evaluation),
      );
    }),
  );

  router.get(
    "/evaluations/:id",
    requireUser({ api: true }),
    withEvaluation,
    logged("GET /api/evaluations/:id", async (req, res) => {
      const { evaluationId: id } = req;
      const evaluation = repository.findEvaluation(id);
      return sendChecked(
        res,
        storedEvaluationSchema,
        evaluation,
        `evaluation ${id}`,
      );
    }),
  );

  router.get(
    "/prompts/:id",
    requireUser({ api: true }),
    logged("GET /api/prompts/:id", async (req, res) => {
      const id = ownedId(req.params.id, {
        resolve: prompts.findIdByPublicId,
        ownerOf: prompts.ownerOf,
        allows: (ownerId) => ownerId === req.user.id,
      });
      if (id === null) return missingPrompt(res);

      const entry = prompts.findById(id);
      return res.status(200).json({
        public_id: entry.public_id,
        name: entry.name,
        body: entry.body,
      });
    }),
  );

  router.get("/config", (_req, res) => res.json(clientConfig(currentLimits())));

  router.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      maintenance: settings.get("maintenance_mode") === true,
    });
  });

  return router;
}
