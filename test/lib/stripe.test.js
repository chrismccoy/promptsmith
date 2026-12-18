import test from "node:test";
import assert from "node:assert/strict";
import { createStripeClient } from "../../lib/stripe.js";
import { createConfig } from "../../config/index.js";

const quietLogger = { log() {}, warn() {}, error() {} };

test("no client when payments are switched off", () => {
  const config = createConfig({
    STRIPE_ENABLED: "false",
    STRIPE_SECRET_KEY: "sk_test_x",
  });
  assert.equal(createStripeClient({ config, logger: quietLogger }), null);
});

test("no client, and a warning, when switched on without a key", () => {
  const warnings = [];
  const config = createConfig({
    STRIPE_ENABLED: "true",
    STRIPE_SECRET_KEY: "",
  });
  const client = createStripeClient({
    config,
    logger: { ...quietLogger, warn: (message) => warnings.push(message) },
  });

  assert.equal(client, null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /STRIPE_SECRET_KEY/);
});

test("a client when switched on with a key", () => {
  const config = createConfig({
    STRIPE_ENABLED: "true",
    STRIPE_SECRET_KEY: "sk_test_x",
  });
  const client = createStripeClient({ config, logger: quietLogger });

  assert.notEqual(client, null);
  assert.equal(typeof client.checkout.sessions.create, "function");
});

test("the webhook secret is read but never defaulted to something usable", () => {
  const config = createConfig({});
  assert.equal(config.payments.webhookSecret, "");
});
