import nodemailer from "nodemailer";

export const NULL_MAILER = Object.freeze({
  send: async () => ({ ok: false, error: "mail is off" }),
  describe: () => "not configured",
});

function isUsable(mail) {
  return Boolean(mail?.enabled && mail.host && mail.from);
}

export function createMailer({ config, logger, transport }) {
  const mail = config.mail;

  if (!transport && !isUsable(mail)) {
    logger.log(
      mail?.enabled
        ? "Mail is enabled but not configured (SMTP_HOST and MAIL_FROM are both required); nothing will be sent."
        : "Mail is off (MAIL_ENABLED); nothing will be sent.",
    );
    return NULL_MAILER;
  }

  const wire =
    transport ??
    nodemailer.createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.secure,
      ...(mail.user ? { auth: { user: mail.user, pass: mail.pass } } : {}),
      tls: { rejectUnauthorized: mail.rejectUnauthorized },
    });

  async function send({ to, subject, text, html, from, headers }) {
    try {
      const result = await wire.sendMail({
        from: from || mail.from,
        to,
        subject,
        text,
        ...(html === undefined ? {} : { html }),
        ...(headers === undefined ? {} : { headers }),
      });
      return { ok: true, id: result?.messageId };
    } catch (failure) {
      logger.warn(
        `Mail to a recipient at ${domainOf(to)} was not delivered: ${failure.message}`,
      );
      return { ok: false, error: failure.message };
    }
  }

  function describe() {
    return `${mail.host}:${mail.port}, ${mail.user ? "authenticated" : "unauthenticated"}`;
  }

  return { send, describe };
}

export function createMemoryMailer() {
  const sent = [];
  return {
    send: async (message) => {
      sent.push(message);
      return { ok: true, id: `memory-${sent.length}` };
    },
    describe: () => "memory",
    sent,
  };
}

function domainOf(address) {
  const text = String(address ?? "");
  const at = text.lastIndexOf("@");
  return at === -1
    ? "an unknown domain"
    : text.slice(at + 1).replace(/[>\s].*$/, "");
}
