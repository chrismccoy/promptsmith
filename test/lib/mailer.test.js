import test from "node:test";
import assert from "node:assert/strict";
import {
  createMailer,
  createMemoryMailer,
  NULL_MAILER,
} from "../../lib/mailer.js";
import { createConfig } from "../../config/index.js";
import { createMemoryLogger } from "../../lib/logger.js";

function mailOn(overrides = {}) {
  return createConfig({
    MAIL_ENABLED: "true",
    SMTP_HOST: "smtp.example.com",
    MAIL_FROM: "no-reply@example.com",
    ...overrides,
  });
}

test("mail off, or unconfigured, is the null mailer", async () => {
  for (const config of [
    createConfig({}),
    mailOn({ MAIL_ENABLED: "false" }),
    mailOn({ SMTP_HOST: "" }),
    mailOn({ MAIL_FROM: "" }),
  ]) {
    const mailer = createMailer({ config, logger: createMemoryLogger() });
    const result = await mailer.send({ to: "a@b.co", subject: "s", text: "t" });
    assert.equal(result.ok, false, "nothing is sent");
  }
});

test("the null mailer says why once, at build time, not once per message", async () => {
  const logger = createMemoryLogger();
  const mailer = createMailer({ config: mailOn({ SMTP_HOST: "" }), logger });
  const before = logger.lines.length;

  await mailer.send({ to: "a@b.co", subject: "s", text: "t" });
  await mailer.send({ to: "a@b.co", subject: "s", text: "t" });

  assert.equal(logger.lines.length, before, "a quiet mailer stays quiet");
  assert.ok(
    logger.lines.some((line) => /mail/i.test(line.message)),
    "and the reason was stated when it was built",
  );
});

test("describe names the transport and never the password", () => {
  const config = mailOn({ SMTP_USER: "postmaster", SMTP_PASS: "hunter2" });
  const described = createMailer({
    config,
    logger: createMemoryLogger(),
  }).describe();

  assert.match(described, /smtp\.example\.com:587/);
  assert.match(described, /authenticated/);
  assert.doesNotMatch(
    described,
    /hunter2/,
    "a password never reaches a page or a log",
  );
});

test("describe says so when there is no transport", () => {
  const mailer = createMailer({
    config: createConfig({}),
    logger: createMemoryLogger(),
  });

  assert.equal(mailer.describe(), "not configured");
});

test("a transport that rejects becomes a returned failure, never a throw", async () => {
  const logger = createMemoryLogger();
  const mailer = createMailer({
    config: mailOn(),
    logger,
    transport: {
      sendMail: async () => {
        throw new Error("connect ECONNREFUSED 10.0.0.1:587");
      },
    },
  });

  const result = await mailer.send({ to: "a@b.co", subject: "s", text: "t" });

  assert.equal(result.ok, false);
  assert.match(result.error, /ECONNREFUSED/);
  assert.ok(logger.lines.some((line) => line.level === "warn"));
});

test("a transport that throws synchronously is caught too", async () => {
  const mailer = createMailer({
    config: mailOn(),
    logger: createMemoryLogger(),
    transport: {
      sendMail() {
        throw new TypeError("a bug in the transport, not a refusal");
      },
    },
  });

  const result = await mailer.send({ to: "a@b.co", subject: "s", text: "t" });
  assert.equal(result.ok, false);
});

test("a send carries the configured From and the caller supplies the rest", async () => {
  const sent = [];
  const mailer = createMailer({
    config: mailOn(),
    logger: createMemoryLogger(),
    transport: {
      sendMail: async (message) => {
        sent.push(message);
        return { messageId: "<abc@example.com>" };
      },
    },
  });

  const result = await mailer.send({
    to: "reader@example.com",
    subject: "Your link",
    text: "plain",
    html: "<p>rich</p>",
  });

  assert.deepEqual(sent, [
    {
      from: "no-reply@example.com",
      to: "reader@example.com",
      subject: "Your link",
      text: "plain",
      html: "<p>rich</p>",
    },
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.id, "<abc@example.com>");
});

test("a From on the message wins over the one the transport was built with", async () => {
  const sent = [];
  const mailer = createMailer({
    config: mailOn(),
    logger: createMemoryLogger(),
    transport: {
      sendMail: async (message) => {
        sent.push(message);
        return { messageId: "<abc@example.com>" };
      },
    },
  });

  await mailer.send({
    from: "desk@example.test",
    to: "reader@example.com",
    subject: "Your link",
    text: "plain",
  });

  assert.equal(sent[0].from, "desk@example.test");
});

test("a caller with no opinion still gets the configured From", async () => {
  const sent = [];
  const mailer = createMailer({
    config: mailOn(),
    logger: createMemoryLogger(),
    transport: {
      sendMail: async (message) => {
        sent.push(message);
        return { messageId: "<abc@example.com>" };
      },
    },
  });

  await mailer.send({
    to: "reader@example.com",
    subject: "Your link",
    text: "plain",
  });
  await mailer.send({
    from: "",
    to: "reader@example.com",
    subject: "Your link",
    text: "plain",
  });

  assert.deepEqual(
    sent.map((message) => message.from),
    ["no-reply@example.com", "no-reply@example.com"],
    "an empty one is no opinion either, not an instruction to send blank",
  );
});

test("the memory mailer keeps what it was asked to send", async () => {
  const mailer = createMemoryMailer();
  await mailer.send({ to: "a@b.co", subject: "s", text: "t" });

  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0].to, "a@b.co");
  assert.equal(mailer.describe(), "memory");
});

test("NULL_MAILER is inert and shared", async () => {
  assert.equal(
    (await NULL_MAILER.send({ to: "a@b.co", subject: "s", text: "t" })).ok,
    false,
  );
  assert.equal(NULL_MAILER.describe(), "not configured");
  assert.throws(() => {
    NULL_MAILER.send = null;
  }, TypeError);
});

test("headers a caller supplies reach the transport", async () => {
  const sent = [];
  const mailer = createMailer({
    config: mailOn(),
    logger: createMemoryLogger(),
    transport: {
      sendMail: async (message) => (sent.push(message), { messageId: "id-1" }),
    },
  });

  await mailer.send({
    to: "a@b.co",
    subject: "s",
    text: "t",
    headers: { "List-Unsubscribe": "<mailto:ops@example.test>" },
  });

  assert.deepEqual(sent[0].headers, {
    "List-Unsubscribe": "<mailto:ops@example.test>",
  });
});

test("a message with no headers of its own carries no headers key at all", async () => {
  const sent = [];
  const mailer = createMailer({
    config: mailOn(),
    logger: createMemoryLogger(),
    transport: {
      sendMail: async (message) => (sent.push(message), { messageId: "id-1" }),
    },
  });

  await mailer.send({ to: "a@b.co", subject: "s", text: "t" });

  assert.equal("headers" in sent[0], false);
});
