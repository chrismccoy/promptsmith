import test from "node:test";
import assert from "node:assert/strict";
import {
  validateContact,
  MAX_SUBJECT,
  MAX_MESSAGE,
} from "../../domain/contact.js";

const good = {
  email: "stranger@example.com",
  subject: "A question",
  message: "How does this work?",
};

test("an ordinary message is accepted, trimmed", () => {
  const result = validateContact({
    email: "  stranger@example.com ",
    subject: " Hi ",
    message: " Hello ",
  });

  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.value, {
    email: "stranger@example.com",
    subject: "Hi",
    message: "Hello",
  });
});

test("a newline in the address is removed, not merely refused", () => {
  const result = validateContact({
    ...good,
    email: "a@b.co\nBcc: victim@example.com",
  });

  if (result.ok) {
    assert.doesNotMatch(result.value.email, /[\r\n]/);
    assert.doesNotMatch(result.value.email, /Bcc/i);
  } else {
    assert.match(result.error, /email/i);
  }
});

test("a carriage return in the subject is removed too, because it becomes one", () => {
  const result = validateContact({
    ...good,
    subject: "Hello\r\nBcc: victim@example.com",
  });

  assert.equal(result.ok, true, result.error);
  assert.doesNotMatch(result.value.subject, /[\r\n]/);
});

test("an oversized field is refused rather than truncated", () => {
  const long = validateContact({
    ...good,
    message: "x".repeat(MAX_MESSAGE + 1),
  });
  assert.equal(long.ok, false);
  assert.match(long.error, /too long/i);

  const wordy = validateContact({
    ...good,
    subject: "x".repeat(MAX_SUBJECT + 1),
  });
  assert.equal(wordy.ok, false);
  assert.match(wordy.error, /too long/i);
});

test("an empty field is refused, and says which", () => {
  for (const field of ["email", "subject", "message"]) {
    const result = validateContact({ ...good, [field]: "   " });

    assert.equal(result.ok, false, field);
    assert.match(result.error, new RegExp(field, "i"), field);
  }
});

test("an address that is not one is refused", () => {
  for (const email of ["not an address", "a@", "@b.co", "a b@c.co"]) {
    assert.equal(validateContact({ ...good, email }).ok, false, email);
  }
});

test("a missing body is refused rather than throwing", () => {
  assert.equal(validateContact(undefined).ok, false);
  assert.equal(validateContact({}).ok, false);
});
