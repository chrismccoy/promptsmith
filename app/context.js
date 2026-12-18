import { config as defaultConfig } from "../config/index.js";
import { openDatabase } from "../db/database.js";
import { createEvaluationsRepository } from "../db/evaluations.repository.js";
import { createProvider } from "../services/openai.service.js";
import { createEvaluationService } from "../services/evaluation.service.js";
import { createUsersRepository } from "../db/users.repository.js";
import { createSessionsRepository } from "../db/sessions.repository.js";
import { createSettingsRepository } from "../db/settings.repository.js";
import { createCreditsRepository } from "../db/credits.repository.js";
import { createPasswordTokensRepository } from "../db/password-tokens.repository.js";
import { createPromptsRepository } from "../db/prompts.repository.js";
import { createGiftCodesRepository } from "../db/gift-codes.repository.js";
import { createSubmissionsRepository } from "../db/submissions.repository.js";
import { createInvestigationsRepository } from "../db/investigations.repository.js";
import { createHeldPromptsRepository } from "../db/held-prompts.repository.js";
import { createContentRepository } from "../db/content.repository.js";
import { createSettingsService } from "../domain/settings.js";
import { createBillingRepository } from "../db/billing.repository.js";
import { createWebhookEventsRepository } from "../db/webhook-events.repository.js";
import { createRefundsRepository } from "../db/refunds.repository.js";
import { createStripeClient } from "../lib/stripe.js";
import { createCheckout } from "../services/checkout/index.js";
import { contentDefaults } from "../domain/content/index.js";
import { createAuthService } from "../services/auth.service.js";
import { createGiftService } from "../services/gift.service.js";
import { createSubmissionService } from "../services/submission.service.js";
import { CONSOLE_LOGGER } from "../lib/logger.js";
import { createMailer } from "../lib/mailer.js";
import { createNotifyService } from "../services/notify.service.js";
import { createRateLimitStore } from "../lib/rate-limit.js";

export function createAppContext({
  config = defaultConfig,
  db,
  client = null,
  logger = CONSOLE_LOGGER,
  mailer = null,
  stripeClient = null,
} = {}) {
  const database = db ?? openDatabase(config.db.file, { logger });
  const repository = createEvaluationsRepository(database, { logger });
  const provider = createProvider({ openai: config.openai, client });
  const service = createEvaluationService({ provider, repository, logger });

  const users = createUsersRepository(database);
  const prompts = createPromptsRepository(database);
  const giftCodes = createGiftCodesRepository(database);
  const submissions = createSubmissionsRepository(database);
  const investigations = createInvestigationsRepository(database);
  const heldPrompts = createHeldPromptsRepository(database);
  const content = createContentRepository(database, { logger });
  const credits = createCreditsRepository(database);
  const sessionStore = createSessionsRepository(database);
  const settings = createSettingsService({
    repository: createSettingsRepository(database, { logger }),
    config,
  });
  const passwordTokens = createPasswordTokensRepository(database, {
    tokenDays: () => settings.all().password_token_days,
  });
  const wire = mailer ?? createMailer({ config, logger });
  const notify = createNotifyService({
    mailer: wire,
    config,
    settings,
    users,
    logger,
  });

  const gift = createGiftService({ db: database, giftCodes, credits });
  const submissionService = createSubmissionService({
    db: database,
    submissions,
    credits,
    service,
    settings,
    logger,
    notify,
  });
  const stripe = stripeClient ?? createStripeClient({ config, logger });
  const billing = createBillingRepository(database);
  const webhookEvents = createWebhookEventsRepository(database);
  const refunds = createRefundsRepository(database);
  const checkout = stripe ? createCheckout({ stripe, settings, logger }) : null;

  const auth = createAuthService({
    users,
    sessions: sessionStore,
    sessionDays: config.session.days,
  });

  const rateLimits = createRateLimitStore(database);

  return {
    config,
    logger,
    rateLimits,
    prompts,
    giftCodes,
    gift,
    db: database,
    repository,
    provider,
    service,
    users,
    sessionStore,
    settings,
    credits,
    passwordTokens,
    auth,
    mailer: wire,
    notify,
    submissions,
    submissionService,
    content,
    investigations,
    heldPrompts,
    stripe,
    billing,
    webhookEvents,
    refunds,
    checkout,
  };
}

export function prepareStorage({
  content,
  submissionService,
  sessionStore,
  heldPrompts,
  logger = CONSOLE_LOGGER,
}) {
  content.seed(contentDefaults());
  sweepStorage({ sessionStore, heldPrompts });

  const interrupted = submissionService.recover();
  if (interrupted > 0) {
    logger.warn(
      `Failed and refunded ${interrupted} submission(s) interrupted by a restart.`,
    );
  }
  return interrupted;
}

export function sweepStorage({ sessionStore, heldPrompts }) {
  return (sessionStore?.sweepExpired() ?? 0) + (heldPrompts?.sweep() ?? 0);
}
