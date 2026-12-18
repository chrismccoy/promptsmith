import {
  invited as invitedMessage,
  passwordReset as resetMessage,
  analysisReady as readyMessage,
  analysisFailed as failedMessage,
  paymentReceived as paymentMessage,
  paymentFailed as failedPaymentMessage,
  refundRequested as refundRequestedMessage,
  refundDecided as refundDecidedMessage,
  contactReceived as contactMessage,
  senderAddress,
} from "../domain/messages.js";

export function createNotifyService({
  mailer,
  config,
  settings,
  users,
  logger,
}) {
  function unsubscribeHeader(kind, mail) {
    if (kind !== "mail_analysis" || !mail.mail_operator) return {};
    return {
      headers: { "List-Unsubscribe": `<mailto:${mail.mail_operator}>` },
    };
  }

  async function deliver({ kind, userId, build }) {
    const mail = settings.all();
    if (!mail.mail_enabled || !mail[kind]) return false;

    if (!config.publicUrl) {
      logger.warn(
        "PUBLIC_URL is unset, so no mail was sent: a link would point at this host.",
      );
      return false;
    }

    if (!mail.mail_from) return false;

    const account = users.findById(userId);
    if (!account) return false;

    try {
      const result = await mailer.send({
        from: senderAddress({
          address: mail.mail_from,
          name: mail.mail_from_name,
        }),
        to: account.email,
        ...build(account, config.publicUrl),
        ...unsubscribeHeader(kind, mail),
      });
      return result.ok === true;
    } catch (failure) {
      logger.warn(
        `Mail to account ${account.id} raised instead of reporting: ${failure.message}`,
      );
      return false;
    }
  }

  function invited(userId, { token, invitedBy }) {
    return deliver({
      kind: "mail_credentials",
      userId,
      build: (account, base) =>
        invitedMessage({
          email: account.email,
          link: `${base}/set-password/${token}`,
          days: settings.all().password_token_days,
          invitedBy,
        }),
    });
  }

  function passwordReset(userId, { token }) {
    return deliver({
      kind: "mail_credentials",
      userId,
      build: (account, base) =>
        resetMessage({
          email: account.email,
          link: `${base}/set-password/${token}`,
          days: settings.all().password_token_days,
        }),
    });
  }

  function analysisReady(userId, { prompt, score, publicId }) {
    return deliver({
      kind: "mail_analysis",
      userId,
      build: (_account, base) =>
        readyMessage({ prompt, score, link: `${base}/e/${publicId}` }),
    });
  }

  function analysisFailed(userId, { prompt }) {
    return deliver({
      kind: "mail_analysis",
      userId,
      build: (_account, base) =>
        failedMessage({ prompt, link: `${base}/submit` }),
    });
  }

  function paymentReceived(userId, details) {
    return deliver({
      kind: "mail_payments",
      userId,
      build: (_account, base) =>
        paymentMessage({ ...details, link: `${base}/account/billing` }),
    });
  }

  function paymentFailed(userId) {
    return deliver({
      kind: "mail_payments",
      userId,
      build: (_account, base) =>
        failedPaymentMessage({ link: `${base}/billing/portal` }),
    });
  }

  function refundDecided(userId, decision) {
    return deliver({
      kind: "mail_payments",
      userId,
      build: (_account, base) =>
        refundDecidedMessage({ ...decision, link: `${base}/account/billing` }),
    });
  }

  async function refundRequested({ email, price, reason }) {
    const mail = settings.all();
    if (
      !mail.mail_enabled ||
      !mail.mail_payments ||
      !mail.mail_operator ||
      !mail.mail_from
    ) {
      return false;
    }
    if (!config.publicUrl) return false;

    try {
      const result = await mailer.send({
        from: senderAddress({
          address: mail.mail_from,
          name: mail.mail_from_name,
        }),
        to: mail.mail_operator,
        ...refundRequestedMessage({
          email,
          price,
          reason,
          link: `${config.publicUrl}/admin/refunds`,
        }),
      });
      return result.ok === true;
    } catch (failure) {
      logger.warn(
        `Refund request mail raised instead of reporting: ${failure.message}`,
      );
      return false;
    }
  }

  async function contactReceived({ from, subject, body }) {
    const mail = settings.all();
    if (!mail.mail_enabled || !mail.mail_operator || !mail.mail_from)
      return false;

    try {
      const result = await mailer.send({
        from: senderAddress({
          address: mail.mail_from,
          name: mail.mail_from_name,
        }),
        to: mail.mail_operator,
        ...contactMessage({ from, subject, body }),
      });
      return result.ok === true;
    } catch (failure) {
      logger.warn(
        `Contact message raised instead of reporting: ${failure.message}`,
      );
      return false;
    }
  }

  return {
    invited,
    passwordReset,
    analysisReady,
    analysisFailed,
    paymentReceived,
    paymentFailed,
    refundRequested,
    refundDecided,
    contactReceived,
  };
}
