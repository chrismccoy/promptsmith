import test from "node:test";
import assert from "node:assert/strict";
import { createEvaluationService } from "../../services/evaluation.service.js";
import { createProvider } from "../../services/openai.service.js";
import { NotConfiguredError, DatabaseError } from "../../lib/errors.js";
import {
  makeModelOutput,
  makeStubClient,
  okResponse,
} from "../helpers/fixtures.js";
import { createMemoryLogger } from "../../lib/logger.js";

const recordingRepository = () => {
  const saved = [];
  return {
    saved,
    publicIdOf: () => "a-fixed-slug",
    insertEvaluation(prompt, record, userId) {
      saved.push({ prompt, record, userId });
      return saved.length;
    },
  };
};

const stubProvider = (output, usage = null) => ({
  evaluatePrompt: async () => ({ output, usage }),
});

test("the service grades and stores what the provider returned", async () => {
  const repository = recordingRepository();
  const service = createEvaluationService({
    logger: createMemoryLogger(),
    provider: stubProvider(makeModelOutput()),
    repository,
  });

  const result = await service.createEvaluation("a prompt", 42);

  assert.equal(result.id, 1);
  assert.equal(
    repository.saved[0].userId,
    42,
    "the analysis is stored against its owner",
  );
  assert.equal(result.overall.grade, "B");
  assert.equal(repository.saved.length, 1);
  assert.equal(repository.saved[0].prompt, "a prompt");
  assert.equal(repository.saved[0].record.dimensions.length, 8);
});

test("the grade comes from the server, not from the model", async () => {
  const service = createEvaluationService({
    logger: createMemoryLogger(),
    provider: stubProvider(
      makeModelOutput({
        overall: { score: 4.5, tier: "Expert", summary: "s" },
      }),
    ),
    repository: recordingRepository(),
  });

  const result = await service.createEvaluation("a prompt");
  assert.equal(
    result.overall.tier,
    "Intermediate",
    "the model may not certify its own tier",
  );
  assert.equal(result.overall.grade, "F");
});

test("a storage failure surfaces as a DatabaseError, not a raw driver error", async () => {
  const service = createEvaluationService({
    logger: createMemoryLogger(),
    provider: stubProvider(makeModelOutput()),
    repository: {
      publicIdOf: () => "a-fixed-slug",
      insertEvaluation() {
        throw new DatabaseError("failed to store evaluation: SQLITE_FULL");
      },
    },
  });

  await assert.rejects(
    () => service.createEvaluation("a prompt"),
    DatabaseError,
  );
});

test("a provider with no key refuses before any request is made", async () => {
  const provider = createProvider({
    openai: { apiKey: "", model: "gpt-6.1-terra" },
  });
  await assert.rejects(
    () => provider.evaluatePrompt("a prompt"),
    NotConfiguredError,
  );
});

test("an injected client is used instead of a real one, and gets the configured model", async () => {
  let seen = null;
  const provider = createProvider({
    openai: { apiKey: "", model: "test-model" },
    client: makeStubClient(async (request) => {
      seen = request;
      return okResponse(makeModelOutput());
    }),
  });

  await provider.evaluatePrompt("a prompt");
  assert.equal(
    seen.model,
    "test-model",
    "a stub client must not need an API key",
  );
});

test("two services can run side by side without sharing state", async () => {
  const first = recordingRepository();
  const second = recordingRepository();
  const a = createEvaluationService({
    provider: stubProvider(makeModelOutput()),
    repository: first,
  });
  const b = createEvaluationService({
    provider: stubProvider(makeModelOutput()),
    repository: second,
  });

  await a.createEvaluation("one");
  await b.createEvaluation("two");
  await b.createEvaluation("three");

  assert.equal(first.saved.length, 1);
  assert.equal(second.saved.length, 2);
});

function recordingProvider(openai = {}) {
  let seen = null;
  const provider = createProvider({
    openai: {
      apiKey: "",
      model: "test-model",
      reasoningEffort: "medium",
      ...openai,
    },
    client: makeStubClient(async (request) => {
      seen = request;
      return okResponse(makeModelOutput());
    }),
  });
  return { provider, sent: () => seen };
}

test("the reasoning effort asked for is what the request carries", async () => {
  const { provider, sent } = recordingProvider();

  await provider.evaluatePrompt("a prompt", { effort: "xhigh" });

  assert.deepEqual(sent().reasoning, { effort: "xhigh" });
});

test("an empty effort leaves reasoning off the request entirely", async () => {
  const { provider, sent } = recordingProvider();

  await provider.evaluatePrompt("a prompt", { effort: "" });

  assert.ok(
    !("reasoning" in sent()),
    "the key is present, so a non-reasoning model would refuse",
  );
});

test("effort falls back to the configured one when a caller names none", async () => {
  const { provider, sent } = recordingProvider({ reasoningEffort: "low" });

  await provider.evaluatePrompt("a prompt");

  assert.deepEqual(sent().reasoning, { effort: "low" });
});

test("the service hands the provider the model, and leaves the effort to config", async () => {
  let seen = null;
  const service = createEvaluationService({
    provider: {
      evaluatePrompt: async (prompt, options) => {
        seen = options;
        return { output: makeModelOutput(), usage: null };
      },
    },
    repository: recordingRepository(),
  });

  await service.createEvaluation("a prompt", 1, { model: "gpt-6.2-astra" });

  assert.deepEqual(
    seen,
    { model: "gpt-6.2-astra" },
    "the effort is not a per-call choice",
  );
});
