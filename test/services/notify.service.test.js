import test from "node:test";
import assert from "node:assert/strict";
import { createNotifyService } from "../../services/notify.service.js";
import { createMemoryMailer } from "../../lib/mailer.js";
import { createMemoryLogger } from "../../lib/logger.js";
import { createConfig } from "../../config/index.js";
import { defaultSettings } from "../../domain/settings.js";

function world({
  config = createConfig({
    MAIL_ENABLED: "true",
    PUBLIC_URL: "https://p.example.com",
    MAIL_FROM: "promptsmith@example.test",
  }),
  ...rest
} = {}) {
  const mailer = createMemoryMailer();
  const logger = createMemoryLogger();
  const notify = createNotifyService({
    mailer,
    config,
    logger,
    settings: { all: () => defaultSettings(config) },
    users: {
      findById: (id) =>
        id === 1 ? { id: 1, email: "reader@example.com" } : null,
    },
    ...rest,
  });
  return { notify, mailer, logger };
}

test("an invite goes to the address on the account, not one it was handed", async () => {
  const { notify, mailer } = world();

  assert.equal(
    await notify.invited(1, {
      token: "tok123",
      invitedBy: "admin@example.com",
    }),
    true,
  );
  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0].to, "reader@example.com");
  assert.match(
    mailer.sent[0].text,
    /https:\/\/p\.example\.com\/set-password\/tok123/,
  );
});

test("an unknown account is not a crash, and sends nothing", async () => {
  const { notify, mailer } = world();

  assert.equal(
    await notify.invited(999, {
      token: "tok123",
      invitedBy: "admin@example.com",
    }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("a switched-off message type sends nothing", async () => {
  const { notify, mailer } = world({
    config: createConfig({
      PUBLIC_URL: "https://p.example.com",
      MAIL_FROM: "promptsmith@example.test",
      MAIL_CREDENTIALS: "false",
    }),
  });

  assert.equal(
    await notify.invited(1, {
      token: "tok123",
      invitedBy: "admin@example.com",
    }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("the credentials switch governs resets as well as invites", async () => {
  const { notify, mailer } = world({
    config: createConfig({
      PUBLIC_URL: "https://p.example.com",
      MAIL_FROM: "promptsmith@example.test",
      MAIL_CREDENTIALS: "false",
    }),
  });

  assert.equal(await notify.passwordReset(1, { token: "tok123" }), false);
  assert.equal(mailer.sent.length, 0);
});

test("the analysis switch governs the failure notice as well as the result", async () => {
  const { notify, mailer } = world({
    config: createConfig({
      PUBLIC_URL: "https://p.example.com",
      MAIL_FROM: "promptsmith@example.test",
      MAIL_ANALYSIS: "false",
    }),
  });

  assert.equal(await notify.analysisFailed(1, { prompt: "a prompt" }), false);
  assert.equal(mailer.sent.length, 0);
});

test("no public URL means no message, and a line saying why", async () => {
  const { notify, mailer, logger } = world({
    config: createConfig({ MAIL_ENABLED: "true" }),
  });

  assert.equal(
    await notify.invited(1, {
      token: "tok123",
      invitedBy: "admin@example.com",
    }),
    false,
  );
  assert.equal(mailer.sent.length, 0, "a localhost link is worse than no link");
  assert.ok(logger.lines.some((line) => /PUBLIC_URL/.test(line.message)));
});

test("a mailer that fails does not become an exception", async () => {
  const { notify } = world({
    mailer: {
      send: async () => ({ ok: false, error: "relay refused" }),
      describe: () => "x",
    },
  });

  assert.equal(
    await notify.invited(1, {
      token: "tok123",
      invitedBy: "admin@example.com",
    }),
    false,
  );
});

test("a mailer that throws does not become an exception either", async () => {
  const { notify } = world({
    mailer: {
      send: async () => {
        throw new Error("a bug below us");
      },
      describe: () => "x",
    },
  });

  assert.equal(
    await notify.invited(1, {
      token: "tok123",
      invitedBy: "admin@example.com",
    }),
    false,
  );
});

test("a reset is the reset message, not the invite one", async () => {
  const { notify, mailer } = world();
  await notify.passwordReset(1, { token: "tok456" });

  assert.match(mailer.sent[0].subject, /reset/i);
  assert.match(mailer.sent[0].text, /\/set-password\/tok456/);
});

test("an analysis link points at the review permalink", async () => {
  const { notify, mailer } = world();
  await notify.analysisReady(1, {
    prompt: "write a haiku",
    score: 8.4,
    publicId: "K3f9qP2xLm01",
  });

  assert.match(
    mailer.sent[0].text,
    /https:\/\/p\.example\.com\/e\/K3f9qP2xLm01/,
  );
});

test("a payment confirmation names the amount, the plan and what it bought", async () => {
  const { notify, mailer } = world();

  const sent = await notify.paymentReceived(1, {
    planName: "Pro",
    price: "$19",
    credits: 200,
  });

  assert.equal(sent, true);
  assert.match(mailer.sent[0].text, /\$19/);
  assert.match(mailer.sent[0].text, /Pro/);
  assert.match(mailer.sent[0].text, /200 credits/);
  assert.match(
    mailer.sent[0].text,
    /https:\/\/p\.example\.com\/account\/billing/,
  );
});

test("a failed charge says what to do about it, not only what happened", async () => {
  const { notify, mailer } = world();

  assert.equal(await notify.paymentFailed(1), true);
  assert.match(mailer.sent[0].subject, /did not go through/i);
  assert.match(
    mailer.sent[0].text,
    /https:\/\/p\.example\.com\/billing\/portal/,
  );
});

test("payment mail can be switched off on its own", async () => {
  const { notify, mailer } = world({
    config: createConfig({
      PUBLIC_URL: "https://p.example.com",
      MAIL_PAYMENTS: "false",
    }),
  });

  assert.equal(
    await notify.paymentReceived(1, {
      planName: "Pro",
      price: "$19",
      credits: 200,
    }),
    false,
  );
  assert.equal(await notify.paymentFailed(1), false);
  assert.equal(mailer.sent.length, 0);
});

test("the switches are read per send, so turning one off needs no restart", () => {
  let wanted = true;
  const config = createConfig({
    MAIL_ENABLED: "true",
    PUBLIC_URL: "https://p.example.com",
    MAIL_FROM: "promptsmith@example.test",
  });
  const mailer = createMemoryMailer();
  const notify = createNotifyService({
    mailer,
    config,
    logger: createMemoryLogger(),
    settings: {
      all: () => ({ ...defaultSettings(config), mail_credentials: wanted }),
    },
    users: { findById: () => ({ id: 1, email: "reader@example.com" }) },
  });

  return notify
    .invited(1, { token: "one", invitedBy: "admin@example.com" })
    .then((first) => {
      assert.equal(first, true);
      wanted = false;
      return notify.invited(1, {
        token: "two",
        invitedBy: "admin@example.com",
      });
    })
    .then((second) => {
      assert.equal(second, false, "the same service, a different answer");
      assert.equal(mailer.sent.length, 1, "and only the first one went");
    });
});

function withMail(mail) {
  const config = createConfig({
    PUBLIC_URL: "https://p.example.com",
    MAIL_ENABLED: "true",
    MAIL_CREDENTIALS: "true",
    MAIL_ANALYSIS: "true",
    MAIL_PAYMENTS: "true",
    MAIL_OPERATOR: "from-the-environment@example.test",
    MAIL_FROM: "from-the-environment@example.test",
  });
  const mailer = createMemoryMailer();
  const notify = createNotifyService({
    mailer,
    config,
    logger: createMemoryLogger(),
    settings: { all: () => ({ ...defaultSettings(config), ...mail }) },
    users: { findById: () => ({ id: 1, email: "reader@example.com" }) },
  });
  return { notify, mailer };
}

test("each switch governs its own kind of message and no other", async () => {
  const credentials = withMail({ mail_credentials: false });
  assert.equal(
    await credentials.notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    false,
  );
  assert.equal(
    await credentials.notify.analysisReady(1, {
      prompt: "p",
      score: 7,
      publicId: "x",
    }),
    true,
  );
  assert.equal(
    await credentials.notify.paymentReceived(1, {
      planName: "Pro",
      price: "$9",
      credits: 10,
    }),
    true,
  );

  const analysis = withMail({ mail_analysis: false });
  assert.equal(
    await analysis.notify.analysisReady(1, {
      prompt: "p",
      score: 7,
      publicId: "x",
    }),
    false,
  );
  assert.equal(
    await analysis.notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    true,
  );
  assert.equal(
    await analysis.notify.paymentReceived(1, {
      planName: "Pro",
      price: "$9",
      credits: 10,
    }),
    true,
  );

  const payments = withMail({ mail_payments: false });
  assert.equal(
    await payments.notify.paymentReceived(1, {
      planName: "Pro",
      price: "$9",
      credits: 10,
    }),
    false,
  );
  assert.equal(
    await payments.notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    true,
  );
  assert.equal(
    await payments.notify.analysisReady(1, {
      prompt: "p",
      score: 7,
      publicId: "x",
    }),
    true,
  );
});

test("the contact form goes to the address the settings name", async () => {
  const { notify, mailer } = withMail({
    mail_enabled: true,
    mail_operator: "desk@example.test",
  });

  assert.equal(
    await notify.contactReceived({
      from: "a@b.test",
      subject: "Hi",
      body: "A question.",
    }),
    true,
  );
  assert.equal(mailer.sent[0].to, "desk@example.test");
});

test("the master switch stops contact mail without a restart", async () => {
  const { notify, mailer } = withMail({
    mail_enabled: false,
    mail_operator: "desk@example.test",
  });

  assert.equal(
    await notify.contactReceived({
      from: "a@b.test",
      subject: "Hi",
      body: "A question.",
    }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("no operator address means the message has nowhere to go", async () => {
  const { notify, mailer } = withMail({
    mail_enabled: true,
    mail_operator: "",
  });

  assert.equal(
    await notify.contactReceived({
      from: "a@b.test",
      subject: "Hi",
      body: "A question.",
    }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("a refund request reaches the operator the settings name", async () => {
  const { notify, mailer } = withMail({
    mail_payments: true,
    mail_operator: "desk@example.test",
  });

  assert.equal(
    await notify.refundRequested({
      email: "a@b.test",
      price: "$9",
      reason: "Changed my mind.",
    }),
    true,
  );
  assert.equal(mailer.sent[0].to, "desk@example.test");
});

test("the From address comes from the settings, not from what the transport was built with", async () => {
  const { notify, mailer } = withMail({ mail_from: "desk@example.test" });

  assert.equal(
    await notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    true,
  );
  assert.equal(mailer.sent[0].from, "desk@example.test");
});

test("clearing the From address stops mail rather than offering one no relay accepts", async () => {
  const { notify, mailer } = withMail({ mail_from: "" });

  assert.equal(
    await notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    false,
  );
  assert.equal(
    await notify.analysisReady(1, { prompt: "p", score: 7, publicId: "x" }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("the messages with no account behind them carry the same From", async () => {
  const { notify, mailer } = withMail({
    mail_from: "desk@example.test",
    mail_operator: "ops@example.test",
  });

  assert.equal(
    await notify.contactReceived({
      from: "a@b.test",
      subject: "Hi",
      body: "A question.",
    }),
    true,
  );
  assert.equal(
    await notify.refundRequested({
      email: "a@b.test",
      price: "$9",
      reason: "No longer needed.",
    }),
    true,
  );

  assert.deepEqual(
    mailer.sent.map((message) => message.from),
    ["desk@example.test", "desk@example.test"],
  );
});

test("a blank From stops the messages with no account behind them too", async () => {
  const { notify, mailer } = withMail({
    mail_from: "",
    mail_operator: "ops@example.test",
  });

  assert.equal(
    await notify.contactReceived({
      from: "a@b.test",
      subject: "Hi",
      body: "A question.",
    }),
    false,
  );
  assert.equal(
    await notify.refundRequested({
      email: "a@b.test",
      price: "$9",
      reason: "No.",
    }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("the From carries the name the settings give it", async () => {
  const { notify, mailer } = withMail({
    mail_from: "desk@example.test",
    mail_from_name: "Promptsmith",
  });

  assert.equal(
    await notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    true,
  );
  assert.equal(mailer.sent[0].from, '"Promptsmith" <desk@example.test>');
});

test("the messages with no account behind them carry that name too", async () => {
  const { notify, mailer } = withMail({
    mail_from: "desk@example.test",
    mail_from_name: "Promptsmith",
    mail_operator: "ops@example.test",
  });

  await notify.contactReceived({
    from: "a@b.test",
    subject: "Hi",
    body: "A question.",
  });
  await notify.refundRequested({
    email: "a@b.test",
    price: "$9",
    reason: "No longer needed.",
  });

  assert.deepEqual(
    mailer.sent.map((message) => message.from),
    ['"Promptsmith" <desk@example.test>', '"Promptsmith" <desk@example.test>'],
  );
});

test("an analysis notice says how to stop receiving them", async () => {
  const { notify, mailer } = withMail({
    mail_from: "desk@example.test",
    mail_operator: "ops@example.test",
  });

  assert.equal(
    await notify.analysisReady(1, { prompt: "p", score: 7, publicId: "x" }),
    true,
  );
  assert.equal(
    mailer.sent[0].headers["List-Unsubscribe"],
    "<mailto:ops@example.test>",
  );

  assert.equal(await notify.analysisFailed(1, { prompt: "p" }), true);
  assert.equal(
    mailer.sent[1].headers["List-Unsubscribe"],
    "<mailto:ops@example.test>",
  );
});

test("the mail somebody asked for carries no unsubscribe header", async () => {
  const { notify, mailer } = withMail({
    mail_from: "desk@example.test",
    mail_operator: "ops@example.test",
  });

  await notify.invited(1, { token: "t", invitedBy: "a@b.test" });
  await notify.passwordReset(1, { token: "t" });
  await notify.paymentReceived(1, {
    planName: "Pro",
    price: "$9",
    credits: 10,
  });

  for (const message of mailer.sent) assert.equal(message.headers, undefined);
});

test("with nowhere to send an unsubscribe, the notice carries no header promising one", async () => {
  const { notify, mailer } = withMail({
    mail_from: "desk@example.test",
    mail_operator: "",
  });

  assert.equal(
    await notify.analysisReady(1, { prompt: "p", score: 7, publicId: "x" }),
    true,
  );
  assert.equal(mailer.sent[0].headers, undefined);
});

test("the master switch stops the mail that has an account behind it", async () => {
  const { notify, mailer } = withMail({
    mail_enabled: false,
    mail_from: "desk@example.test",
  });

  assert.equal(
    await notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    false,
  );
  assert.equal(await notify.passwordReset(1, { token: "t" }), false);
  assert.equal(
    await notify.analysisReady(1, { prompt: "p", score: 7, publicId: "x" }),
    false,
  );
  assert.equal(await notify.analysisFailed(1, { prompt: "p" }), false);
  assert.equal(
    await notify.paymentReceived(1, {
      planName: "Pro",
      price: "$9",
      credits: 10,
    }),
    false,
  );
  assert.equal(await notify.paymentFailed(1), false);
  assert.equal(
    await notify.refundDecided(1, { approved: true, price: "$9", note: null }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("the master switch stops a refund request as well, having no account either", async () => {
  const { notify, mailer } = withMail({
    mail_enabled: false,
    mail_from: "desk@example.test",
    mail_operator: "ops@example.test",
  });

  assert.equal(
    await notify.refundRequested({
      email: "a@b.test",
      price: "$9",
      reason: "No.",
    }),
    false,
  );
  assert.equal(mailer.sent.length, 0);
});

test("and with the master switch on, every kind still goes", async () => {
  const { notify, mailer } = withMail({
    mail_enabled: true,
    mail_from: "desk@example.test",
    mail_operator: "ops@example.test",
  });

  assert.equal(
    await notify.invited(1, { token: "t", invitedBy: "a@b.test" }),
    true,
  );
  assert.equal(
    await notify.analysisReady(1, { prompt: "p", score: 7, publicId: "x" }),
    true,
  );
  assert.equal(
    await notify.paymentReceived(1, {
      planName: "Pro",
      price: "$9",
      credits: 10,
    }),
    true,
  );
  assert.equal(
    await notify.refundRequested({
      email: "a@b.test",
      price: "$9",
      reason: "No.",
    }),
    true,
  );
  assert.equal(
    await notify.contactReceived({
      from: "a@b.test",
      subject: "Hi",
      body: "A question.",
    }),
    true,
  );
  assert.equal(mailer.sent.length, 5);
});

test("mail switched off says so once per message, so a quiet deployment is quiet", async () => {
  const config = createConfig({
    MAIL_ENABLED: "true",
    PUBLIC_URL: "https://p.example.com",
    MAIL_FROM: "desk@example.test",
  });
  const logger = createMemoryLogger();
  const notify = createNotifyService({
    mailer: createMemoryMailer(),
    config,
    logger,
    settings: {
      all: () => ({ ...defaultSettings(config), mail_enabled: false }),
    },
    users: { findById: () => ({ id: 1, email: "reader@example.com" }) },
  });

  await notify.invited(1, { token: "t", invitedBy: "a@b.test" });
  await notify.invited(1, { token: "t", invitedBy: "a@b.test" });

  assert.equal(logger.lines.length, 0, "off is a choice, not an incident");
});
