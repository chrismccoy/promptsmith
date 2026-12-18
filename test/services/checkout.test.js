import test from "node:test";
import assert from "node:assert/strict";
import { createCheckout } from "../../services/checkout/index.js";

function makeStub() {
  const calls = [];
  const client = {
    checkout: {
      sessions: {
        create: async (params, options) => {
          calls.push({ method: "checkout.sessions.create", params, options });
          return { id: "cs_1", url: "https://checkout.stripe.test/cs_1" };
        },
      },
    },
    billingPortal: {
      sessions: {
        create: async (params) => {
          calls.push({ method: "billingPortal.sessions.create", params });
          return { url: "https://portal.stripe.test/bps_1" };
        },
      },
    },
    invoices: {
      retrieve: async (id) => {
        calls.push({ method: "invoices.retrieve", id });
        return { id, invoice_pdf: `https://files.stripe.test/${id}.pdf` };
      },
    },
    refunds: {
      create: async (params) => {
        calls.push({ method: "refunds.create", params });
        return { id: "re_1", status: "succeeded" };
      },
    },
    subscriptions: {
      retrieve: async (id) => {
        calls.push({ method: "subscriptions.retrieve", id });
        return { id, items: { data: [{ id: "si_1" }] } };
      },
      update: async (id, params) => {
        calls.push({ method: "subscriptions.update", id, params });
        return { id, ...params };
      },
    },
  };
  return { client, calls };
}

function build(mode = "hosted") {
  const { client, calls } = makeStub();
  const warnings = [];
  const checkout = createCheckout({
    stripe: client,
    settings: { get: () => mode },
    logger: { log() {}, warn: (message) => warnings.push(message), error() {} },
  });
  return { checkout, calls, warnings };
}

const plan = {
  id: "pro",
  name: "Pro",
  cents: 1900,
  cadence: "month",
  credits: 200,
  enabled: true,
};
const user = { id: 7, email: "payer@example.com" };
const where = { customerId: "cus_1", origin: "https://promptsmith.test" };

test("subscribing returns somewhere to send the browser", async () => {
  const { checkout } = build();
  const result = await checkout.startSubscription(user, plan, where);

  assert.equal(result.redirect, "https://checkout.stripe.test/cs_1");
});

test("the price is built from the plan, in whole cents", async () => {
  const { checkout, calls } = build();
  await checkout.startSubscription(user, plan, where);

  const { params } = calls[0];
  const price = params.line_items[0].price_data;
  assert.equal(params.mode, "subscription");
  assert.equal(price.unit_amount, 1900);
  assert.equal(price.recurring.interval, "month");
  assert.equal(price.product_data.name, "Pro");
  assert.equal(params.customer, "cus_1");
});

test("the subscription carries what it needs to be settled by a webhook", async () => {
  const { checkout, calls } = build();
  await checkout.startSubscription(user, plan, where);

  const { metadata } = calls[0].params.subscription_data;
  assert.equal(metadata.user_id, "7");
  assert.equal(metadata.plan_id, "pro");
  assert.equal(metadata.credits, "200");
});

test("the return addresses are absolute and come from the origin given", async () => {
  const { checkout, calls } = build();
  await checkout.startSubscription(user, plan, where);

  assert.equal(
    calls[0].params.success_url,
    "https://promptsmith.test/account/billing",
  );
  assert.equal(calls[0].params.cancel_url, "https://promptsmith.test/pricing");
});

test("a plan that cannot be subscribed to is refused before Stripe is called", async () => {
  const { checkout, calls } = build();

  await assert.rejects(
    () =>
      checkout.startSubscription(
        user,
        { ...plan, cents: 0, cadence: "once" },
        where,
      ),
    /not purchasable/,
  );
  assert.equal(
    calls.length,
    0,
    "and no session was opened on the way to failing",
  );
});

test("the portal returns somewhere to send the browser", async () => {
  const { checkout, calls } = build();
  const result = await checkout.openPortal(where);

  assert.equal(result.redirect, "https://portal.stripe.test/bps_1");
  assert.equal(
    calls[0].params.return_url,
    "https://promptsmith.test/account/billing",
  );
});

test("an invoice url is fetched rather than stored", async () => {
  const { checkout, calls } = build();
  const url = await checkout.invoiceUrl("in_1");

  assert.equal(url, "https://files.stripe.test/in_1.pdf");
  assert.equal(calls[0].method, "invoices.retrieve");
});

test("an unknown mode falls back to the hosted driver rather than failing", async () => {
  const { checkout, warnings } = build("something-else");
  const result = await checkout.startSubscription(user, plan, where);

  assert.equal(result.redirect, "https://checkout.stripe.test/cs_1");
  assert.match(warnings[0], /something-else/);
});

const topUp = {
  credits: 100,
  cents: 1200,
  heading: "Run dry mid-month?",
  body: "b",
  cta: "Buy credits",
};

test("a top-up is a one-time payment, not a subscription", async () => {
  const { checkout, calls } = build();
  const result = await checkout.startTopUp(user, topUp, where);

  assert.equal(result.redirect, "https://checkout.stripe.test/cs_1");
  const { params } = calls[0];
  assert.equal(params.mode, "payment");
  assert.equal(params.line_items[0].price_data.unit_amount, 1200);
  assert.equal(params.line_items[0].price_data.recurring, undefined);
});

test("a top-up asks Stripe for an invoice, which a payment does not produce by itself", async () => {
  const { checkout, calls } = build();
  await checkout.startTopUp(user, topUp, where);

  assert.deepEqual(calls[0].params.invoice_creation, { enabled: true });
});

test("a top-up carries the account and the credits it bought", async () => {
  const { checkout, calls } = build();
  await checkout.startTopUp(user, topUp, where);

  const { metadata } = calls[0].params;
  assert.equal(metadata.user_id, "7");
  assert.equal(metadata.kind, "top_up");
  assert.equal(metadata.credits, "100");
});

test("a top-up that grants nothing is refused before Stripe is called", async () => {
  const { checkout, calls } = build();

  await assert.rejects(
    () => checkout.startTopUp(user, { ...topUp, credits: 0 }, where),
    /not for sale/,
  );
  assert.equal(calls.length, 0);
});

test("an upgrade is charged now", async () => {
  const { checkout, calls } = build();
  await checkout.changePlan(
    user,
    { ...plan, id: "team", name: "Team", cents: 4900, credits: 1000 },
    {
      subscriptionId: "sub_1",
      direction: "upgrade",
    },
  );

  const update = calls.find((call) => call.method === "subscriptions.update");
  assert.equal(update.params.proration_behavior, "always_invoice");
  assert.equal(update.params.items[0].id, "si_1");
  assert.equal(update.params.items[0].price_data.unit_amount, 4900);
});

test("a downgrade changes what is billed next, and charges nothing now", async () => {
  const { checkout, calls } = build();
  await checkout.changePlan(
    user,
    { ...plan, id: "small", name: "Small", cents: 500, credits: 50 },
    {
      subscriptionId: "sub_1",
      direction: "downgrade",
    },
  );

  const update = calls.find((call) => call.method === "subscriptions.update");
  assert.equal(update.params.proration_behavior, "none");
  assert.equal(update.params.billing_cycle_anchor, "unchanged");
});

test("a change rewrites the metadata the webhook settles from", async () => {
  const { checkout, calls } = build();
  await checkout.changePlan(
    user,
    { ...plan, id: "team", name: "Team", cents: 4900, credits: 1000 },
    {
      subscriptionId: "sub_1",
      direction: "upgrade",
    },
  );

  const update = calls.find((call) => call.method === "subscriptions.update");
  assert.equal(update.params.metadata.plan_id, "team");
  assert.equal(update.params.metadata.credits, "1000");
  assert.equal(update.params.metadata.user_id, "7");
});

test("a plan nobody can subscribe to cannot be switched to either", async () => {
  const { checkout, calls } = build();

  await assert.rejects(
    () =>
      checkout.changePlan(
        user,
        { ...plan, cents: 0, cadence: "once" },
        {
          subscriptionId: "sub_1",
          direction: "upgrade",
        },
      ),
    /not purchasable/,
  );
  assert.equal(calls.length, 0);
});

const paidPayment = {
  id: 4,
  cents: 1900,
  refunded_cents: 0,
  stripe_payment_intent_id: "pi_1",
  created_at: new Date().toISOString().replace("T", " ").slice(0, 19),
};

test("a refund is issued against the payment intent", async () => {
  const { checkout, calls } = build();
  const result = await checkout.refund(paidPayment, 1900);

  assert.equal(result.stripeRefundId, "re_1");
  const { params } = calls.find((call) => call.method === "refunds.create");
  assert.equal(params.payment_intent, "pi_1");
  assert.equal(params.amount, 1900);
});

test("a refund says what it was for, so Stripe carries the reason too", async () => {
  const { checkout, calls } = build();
  await checkout.refund(paidPayment, 1900);

  const { params } = calls.find((call) => call.method === "refunds.create");
  assert.equal(params.metadata.payment_id, "4");
});

test("a payment with no intent is refused before Stripe is called", async () => {
  const { checkout, calls } = build();

  await assert.rejects(
    () =>
      checkout.refund({ ...paidPayment, stripe_payment_intent_id: null }, 1900),
    /cannot be refunded/,
  );
  assert.equal(calls.length, 0);
});

test("refunding more than is left is refused before Stripe is called", async () => {
  const { checkout, calls } = build();

  await assert.rejects(
    () => checkout.refund({ ...paidPayment, refunded_cents: 1500 }, 1900),
    /more than remains/,
  );
  assert.equal(calls.length, 0);
});
