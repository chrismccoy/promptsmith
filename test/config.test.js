import test from "node:test";
import assert from "node:assert/strict";
import { createConfig } from "../config/index.js";
import { OPENAI_MODELS } from "../domain/models.js";
import { REASONING_EFFORTS } from "../config/index.js";

test("a public URL is read from the environment and normalised", () => {
  assert.equal(
    createConfig({ PUBLIC_URL: "https://promptsmith.example" }).publicUrl,
    "https://promptsmith.example",
  );
  assert.equal(
    createConfig({ PUBLIC_URL: "https://promptsmith.example/" }).publicUrl,
    "https://promptsmith.example",
    "a trailing slash would double up when a path is appended",
  );
});

test("an absent public URL is null, not an empty string", () => {
  assert.equal(
    createConfig({}).publicUrl,
    null,
    "absent is a state callers branch on",
  );
});

test("mail is off unless every part of it is configured", () => {
  const off = createConfig({});
  assert.equal(off.mail.enabled, false, "silent by default");

  const noHost = createConfig({ MAIL_ENABLED: "true", MAIL_FROM: "a@b.co" });
  assert.equal(
    noHost.mail.enabled,
    true,
    "the switch is what the operator set",
  );
  assert.equal(noHost.mail.host, "", "and the transport is simply absent");

  const on = createConfig({
    MAIL_ENABLED: "true",
    SMTP_HOST: "smtp.example.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "postmaster",
    SMTP_PASS: "secret",
    MAIL_FROM: "Promptsmith <no-reply@example.com>",
  });
  assert.equal(on.mail.host, "smtp.example.com");
  assert.equal(on.mail.port, 465);
  assert.equal(on.mail.secure, true);
  assert.equal(on.mail.from, "Promptsmith <no-reply@example.com>");
  assert.equal(
    on.mail.rejectUnauthorized,
    true,
    "certificates are checked unless refused",
  );
  assert.equal(
    on.mail.credentials,
    true,
    "each message defaults to on once mail is on",
  );
  assert.equal(on.mail.analysis, true);
});

test("a renamed mail switch still reads the name a deployment already has", () => {
  const old = createConfig({
    MAIL_INVITES: "false",
    MAIL_ANALYSIS_READY: "false",
  });

  assert.equal(
    old.mail.credentials,
    false,
    "MAIL_INVITES still switches credentials off",
  );
  assert.equal(
    old.mail.analysis,
    false,
    "MAIL_ANALYSIS_READY still switches analysis off",
  );
});

test("the current name wins over the one it replaced", () => {
  const both = createConfig({
    MAIL_CREDENTIALS: "true",
    MAIL_INVITES: "false",
  });

  assert.equal(both.mail.credentials, true);
});

test("the mail block is frozen with the rest of the configuration", () => {
  const frozen = createConfig({ SMTP_PASS: "secret" });
  assert.throws(() => {
    frozen.mail.pass = "changed";
  }, TypeError);
});

test("TRUST_PROXY is read the way Express means it", () => {
  assert.equal(
    createConfig({ TRUST_PROXY: "1" }).trustProxy,
    1,
    "a hop count is a number",
  );
  assert.equal(createConfig({ TRUST_PROXY: "2" }).trustProxy, 2);
  assert.equal(createConfig({ TRUST_PROXY: "true" }).trustProxy, true);
  assert.equal(createConfig({ TRUST_PROXY: "false" }).trustProxy, false);
  assert.equal(
    createConfig({}).trustProxy,
    false,
    "and absent means trust nothing",
  );

  assert.equal(
    createConfig({ TRUST_PROXY: "loopback" }).trustProxy,
    "loopback",
  );
  assert.equal(
    createConfig({ TRUST_PROXY: "10.0.0.1" }).trustProxy,
    "10.0.0.1",
  );
});

test("every TRUST_PROXY value the docs offer builds an app that boots", async () => {
  const express = (await import("express")).default;
  for (const value of [
    "1",
    "true",
    "false",
    "loopback",
    "10.0.0.1",
    undefined,
  ]) {
    const { trustProxy } = createConfig(
      value === undefined ? {} : { TRUST_PROXY: value },
    );
    assert.doesNotThrow(
      () => express().set("trust proxy", trustProxy),
      String(value),
    );
  }
});

test("the model defaults to the current one and accepts any model on the list", () => {
  assert.equal(createConfig({}).openai.model, "gpt-6-luna");
  for (const model of OPENAI_MODELS) {
    assert.equal(createConfig({ OPENAI_MODEL: model }).openai.model, model);
  }
});

test("a model the settings form could not offer falls back rather than seeding", () => {
  const config = createConfig({ OPENAI_MODEL: "gpt-4o-mini" });
  assert.equal(config.openai.model, "gpt-6-luna");
});

test("reasoning effort defaults to medium and accepts every value the SDK names", () => {
  assert.equal(createConfig({}).openai.reasoningEffort, "medium");
  for (const effort of REASONING_EFFORTS) {
    assert.equal(
      createConfig({ OPENAI_REASONING_EFFORT: effort }).openai.reasoningEffort,
      effort,
    );
  }
});

test("the values the form no longer offers fall back like any other typo", () => {
  for (const gone of ["", "none", "thorough"]) {
    assert.equal(
      createConfig({ OPENAI_REASONING_EFFORT: gone }).openai.reasoningEffort,
      "medium",
    );
  }
});

test("self-serve password reset ships off, and takes an explicit true to switch on", () => {
  assert.equal(createConfig({}).allowPasswordReset, false);
  assert.equal(
    createConfig({ ALLOW_PASSWORD_RESET: "true" }).allowPasswordReset,
    true,
  );

  for (const nearly of ["1", "yes", "TRUE", "on", ""]) {
    assert.equal(
      createConfig({ ALLOW_PASSWORD_RESET: nearly }).allowPasswordReset,
      false,
      `${nearly} is not the string 'true'`,
    );
  }
});
