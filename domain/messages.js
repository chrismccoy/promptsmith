import { EXCERPT_CHARS } from "./previews.js";

export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function excerpt(prompt) {
  const oneLine = String(prompt).replace(/\s+/g, " ").trim();
  return oneLine.length > EXCERPT_CHARS
    ? `${oneLine.slice(0, EXCERPT_CHARS)}…`
    : oneLine;
}

function paragraphs(lines) {
  return lines.map((line) => `<p>${line}</p>`).join("\n");
}

function anchor(link) {
  return `<a href="${escapeHtml(link)}">${escapeHtml(link)}</a>`;
}

export function invited({ email, link, days, invitedBy }) {
  return {
    subject: "Your Promptsmith account",
    text: [
      `${invitedBy} has created a Promptsmith account for ${email}.`,
      "Choose a password here:",
      link,
      `The link works once and expires in ${days} days.`,
    ].join("\n\n"),
    html: paragraphs([
      `${escapeHtml(invitedBy)} has created a Promptsmith account for ${escapeHtml(email)}.`,
      "Choose a password here:",
      anchor(link),
      `The link works once and expires in ${days} days.`,
    ]),
  };
}

export function passwordReset({ email, link, days }) {
  const ignore =
    "If you did not ask for this, ignore this message - nothing has changed.";
  return {
    subject: "Reset your Promptsmith password",
    text: [
      `A password reset was requested for ${email}.`,
      "Set a new one here:",
      link,
      `The link works once and expires in ${days} days.`,
      ignore,
    ].join("\n\n"),
    html: paragraphs([
      `A password reset was requested for ${escapeHtml(email)}.`,
      "Set a new one here:",
      anchor(link),
      `The link works once and expires in ${days} days.`,
      escapeHtml(ignore),
    ]),
  };
}

export function analysisReady({ prompt, score, link }) {
  const shown = excerpt(prompt);
  return {
    subject: `Your prompt scored ${score}`,
    text: [
      `Your prompt scored ${score}.`,
      shown,
      "Read the full review:",
      link,
    ].join("\n\n"),
    html: paragraphs([
      `Your prompt scored ${escapeHtml(score)}.`,
      escapeHtml(shown),
      "Read the full review:",
      anchor(link),
    ]),
  };
}

export function analysisFailed({ prompt, link }) {
  const shown = excerpt(prompt);
  const returned =
    "The credit has been returned to your balance. You can try again here:";
  return {
    subject: "Your prompt could not be reviewed",
    text: ["Your prompt could not be reviewed.", shown, returned, link].join(
      "\n\n",
    ),
    html: paragraphs([
      "Your prompt could not be reviewed.",
      escapeHtml(shown),
      escapeHtml(returned),
      anchor(link),
    ]),
  };
}

export function paymentReceived({ planName, price, credits, link }) {
  const paid = `Thank you. We have received ${price} for ${planName}.`;
  const added = `${credits} credits have been added to your account.`;
  return {
    subject: `Your ${planName} payment of ${price}`,
    text: [paid, added, "Your plan and every payment on it:", link].join(
      "\n\n",
    ),
    html: paragraphs([
      escapeHtml(paid),
      escapeHtml(added),
      "Your plan and every payment on it:",
      anchor(link),
    ]),
  };
}

export function paymentFailed({ link }) {
  const what = "A payment for your Promptsmith plan did not go through.";
  const todo =
    "Your plan is still here and nothing has been lost. Updating your card puts it right:";
  return {
    subject: "A payment did not go through",
    text: [what, todo, link].join("\n\n"),
    html: paragraphs([escapeHtml(what), escapeHtml(todo), anchor(link)]),
  };
}

export function refundRequested({ email, price, reason, link }) {
  const who = `${email} has asked for ${price} back.`;
  return {
    subject: `Refund requested: ${price}`,
    text: [who, "They wrote:", reason, "Decide it here:", link].join("\n\n"),
    html: paragraphs([
      escapeHtml(who),
      "They wrote:",
      escapeHtml(reason),
      "Decide it here:",
      anchor(link),
    ]),
  };
}

export function refundDecided({ approved, price, note, link }) {
  const headline = approved
    ? `Your refund of ${price} has been approved and is on its way back to your card.`
    : `Your request for a refund of ${price} was not approved.`;
  const detail = approved
    ? "The credits it bought have been taken off your balance."
    : note || "No reason was given.";
  return {
    subject: approved ? `Your refund of ${price}` : "About your refund request",
    text: [headline, detail, "Your payments:", link].join("\n\n"),
    html: paragraphs([
      escapeHtml(headline),
      escapeHtml(detail),
      "Your payments:",
      anchor(link),
    ]),
  };
}

export function contactReceived({ from, subject, body }) {
  const heading = `Contact form: ${subject}`;
  const attribution = `From: ${from}`;
  return {
    subject: heading,
    text: [heading, attribution, body].join("\n\n"),
    html: paragraphs([
      escapeHtml(heading),
      escapeHtml(attribution),
      escapeHtml(body),
    ]),
  };
}

export function senderAddress({ address, name = "" }) {
  const display = String(name)
    .replace(/[\r\n]+/g, " ")
    .trim();
  const clean = String(address ?? "")
    .replace(/[\r\n]+/g, "")
    .trim();
  if (!display) return clean;
  return `"${display.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}" <${clean}>`;
}
