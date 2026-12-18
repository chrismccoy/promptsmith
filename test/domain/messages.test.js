import test from "node:test";
import assert from "node:assert/strict";
import {
  invited,
  passwordReset,
  analysisReady,
  analysisFailed,
  senderAddress,
} from "../../domain/messages.js";

const LINK = "https://promptsmith.example.com/set-password/abc123";

test("every message has a subject, a text part and an html part", () => {
  const messages = [
    invited({ email: "a@b.co", link: LINK, days: 7, invitedBy: "admin@b.co" }),
    passwordReset({ email: "a@b.co", link: LINK, days: 7 }),
    analysisReady({ prompt: "write a haiku", score: 8.4, link: LINK }),
    analysisFailed({ prompt: "write a haiku", link: LINK }),
  ];

  for (const message of messages) {
    assert.ok(
      message.subject.length > 0 && message.subject.length < 80,
      message.subject,
    );
    assert.ok(
      message.text.includes(LINK),
      "the text part carries the link as bare text",
    );
    assert.ok(message.html.includes(LINK));
    assert.doesNotMatch(message.text, /<[a-z]/i, "the text part is text");
  }
});

test("an invite says who invited them and how long the link lasts", () => {
  const message = invited({
    email: "new@b.co",
    link: LINK,
    days: 7,
    invitedBy: "admin@b.co",
  });

  assert.match(message.text, /admin@b\.co/);
  assert.match(message.text, /7 days/);
});

test("a reset tells someone who did not ask for it to ignore it", () => {
  const message = passwordReset({ email: "a@b.co", link: LINK, days: 7 });
  assert.match(message.text, /did ?n[o’']t (ask|request)/i);
});

test("a prompt is escaped before it reaches the html part", () => {
  const attack = "<script>alert(1)</script>";
  const message = analysisReady({ prompt: attack, score: 8.4, link: LINK });

  assert.doesNotMatch(
    message.html,
    /<script>/,
    "an email client is a rendering engine",
  );
  assert.match(message.html, /&lt;script&gt;/);
  assert.match(
    message.text,
    /<script>/,
    "and the text part is unchanged, being text",
  );
});

test("a long prompt is trimmed to something an inbox can show", () => {
  const message = analysisReady({
    prompt: "x".repeat(500),
    score: 8.4,
    link: LINK,
  });

  assert.ok(message.text.length < 800, "no wall of prompt in a notification");
  assert.match(message.text, /…/, "and it says it was trimmed");
});

test("a failure says the credit came back", () => {
  const message = analysisFailed({ prompt: "write a haiku", link: LINK });
  assert.match(message.text, /credit/i);
});

test("a sender with no name is the bare address", () => {
  assert.equal(
    senderAddress({ address: "desk@example.test", name: "" }),
    "desk@example.test",
  );
  assert.equal(
    senderAddress({ address: "desk@example.test" }),
    "desk@example.test",
  );
});

test("a sender with a name is that name quoted, in front of the address", () => {
  assert.equal(
    senderAddress({ address: "desk@example.test", name: "Promptsmith" }),
    '"Promptsmith" <desk@example.test>',
  );
});

test("a name carrying a quote or a backslash is escaped, not passed through", () => {
  assert.equal(
    senderAddress({ address: "desk@example.test", name: 'Say "hi"' }),
    '"Say \\"hi\\"" <desk@example.test>',
  );
  assert.equal(
    senderAddress({ address: "desk@example.test", name: "a\\b" }),
    '"a\\\\b" <desk@example.test>',
  );
});

test("a name carrying a newline cannot open a header of its own", () => {
  const sender = senderAddress({
    address: "desk@example.test",
    name: "Promptsmith\r\nBcc: attacker@example.test",
  });

  assert.doesNotMatch(sender, /[\r\n]/);
  assert.match(
    sender,
    /^"Promptsmith Bcc: attacker@example.test" <desk@example.test>$/,
  );
});

test("a name of nothing but spaces is no name at all", () => {
  assert.equal(
    senderAddress({ address: "desk@example.test", name: "   " }),
    "desk@example.test",
  );
});
