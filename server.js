import path from "node:path";
import express from "express";
import ejs from "ejs";
import { ROOT_DIR } from "./lib/root.js";
import { AppError } from "./lib/errors.js";
import { createAppContext } from "./app/context.js";
import { VIEW_HELPERS } from "./lib/presentation.js";
import { createEvaluationRouter } from "./routes/api.routes.js";
import {
  sessionMiddleware,
  notFound,
  notFoundLocals,
} from "./routes/guards.js";
import { bodyErrors } from "./routes/body-errors.js";
import { sameOriginWrites } from "./routes/same-origin.js";
import { shellLocals } from "./routes/shell.js";
import { createAuthRouter } from "./routes/pages/auth.js";
import { createDashboardRouter } from "./routes/pages/dashboard.js";
import { createEvaluationPagesRouter } from "./routes/pages/evaluations.js";
import { createHistoryRouter } from "./routes/pages/history.js";
import { createPromptsRouter } from "./routes/pages/prompts.js";
import { createGiftRouter } from "./routes/pages/gift.js";
import { createAdminDashboardRouter } from "./routes/pages/admin-dashboard.js";
import { createAdminPeopleRouter } from "./routes/pages/admin-people.js";
import { createAdminCredentialsRouter } from "./routes/pages/admin-credentials.js";
import { createAdminSettingsRouter } from "./routes/pages/admin-settings.js";
import { createAdminGiftCodesRouter } from "./routes/pages/admin-gift-codes.js";
import { createAdminRefundsRouter } from "./routes/pages/admin-refunds.js";
import { createAdminInvestigationsRouter } from "./routes/pages/admin-investigations.js";
import { createAccountRouter } from "./routes/pages/account.js";
import { createCredentialsRouter } from "./routes/pages/credentials.js";
import { createSharedRouter } from "./routes/pages/shared.js";
import { createAdminContentRouter } from "./routes/pages/admin-content.js";
import { createAdminContentHistoryRouter } from "./routes/pages/admin-content-history.js";
import { createPublicRouter } from "./routes/pages/public.js";
import { maintenanceMiddleware } from "./routes/maintenance.js";
import { createStripeWebhookRouter } from "./routes/stripe-webhook.js";
import { createSubmissionsRouter } from "./routes/pages/submissions.js";
import { createBillingSellRouter } from "./routes/pages/billing-sell.js";
import { createBillingAccountRouter } from "./routes/pages/billing-account.js";
import { createBillingRefundRouter } from "./routes/pages/billing-refund.js";

export function createApp(context = createAppContext()) {
  const {
    config,
    logger,
    prompts,
    gift,
    giftCodes,
    service,
    repository,
    auth,
    settings,
    credits,
    users,
    passwordTokens,
    notify,
    mailer,
    submissions,
    submissionService,
    investigations,
    heldPrompts,
    content,
    db,
    stripe,
    billing,
    webhookEvents,
    refunds,
    checkout,
    rateLimits,
  } = context;
  const app = express();

  app.disable("x-powered-by");

  app.engine("ejs", ejs.renderFile);
  app.set("view engine", "ejs");
  app.set("views", path.join(ROOT_DIR, "views"));

  Object.assign(app.locals, VIEW_HELPERS);

  app.set("trust proxy", config.trustProxy);

  if (stripe) {
    app.use(
      createStripeWebhookRouter({
        stripe,
        config,
        db,
        billing,
        webhookEvents,
        credits,
        users,
        notify,
        logger,
      }),
    );
  }

  app.use(sameOriginWrites({ config }));

  app.use(express.json({ limit: config.limits.maxBodyBytes }));
  app.use(
    express.urlencoded({ extended: false, limit: config.limits.maxBodyBytes }),
  );
  app.use(bodyErrors());
  app.use(sessionMiddleware(auth));
  app.use(maintenanceMiddleware({ settings }));
  app.use(notFoundLocals({ content }));
  app.use(shellLocals({ credits, repository, prompts, refunds, checkout }));

  app.use(
    createAuthRouter({
      auth,
      config,
      settings,
      credits,
      rateLimits,
      users,
      passwordTokens,
      notify,
    }),
  );
  app.use(createDashboardRouter({ repository, credits, submissions }));
  app.use(
    createEvaluationPagesRouter({
      repository,
      credits,
      prompts,
      heldPrompts,
      settings,
    }),
  );
  app.use(createHistoryRouter({ repository, settings }));
  app.use(createPromptsRouter({ prompts, settings, investigations, users }));
  app.use(
    createGiftRouter({ gift, credits, settings, repository, rateLimits }),
  );
  app.use(createAccountRouter({ auth, config, investigations }));
  app.use(createCredentialsRouter({ auth, users, passwordTokens, config }));
  if (checkout) {
    app.use(
      createAdminRefundsRouter({
        refunds,
        billing,
        credits,
        checkout,
        notify,
        db,
        logger,
      }),
    );
    app.use(
      createBillingSellRouter({
        checkout,
        stripe,
        billing,
        refunds,
        users,
        content,
        settings,
        config,
        logger,
      }),
    );
    app.use(
      createBillingAccountRouter({
        checkout,
        billing,
        refunds,
        users,
        content,
        settings,
        config,
        logger,
      }),
    );
    app.use(createBillingRefundRouter({ billing, refunds, notify }));
  }
  app.use(createAdminDashboardRouter({ users, credits, repository }));
  app.use(
    createAdminPeopleRouter({
      users,
      credits,
      repository,
      prompts,
      auth,
      passwordTokens,
      notify,
      investigations,
      config,
    }),
  );
  app.use(createAdminCredentialsRouter({ users, passwordTokens, notify }));
  app.use(createAdminSettingsRouter({ settings, mailer, config }));
  app.use(createAdminGiftCodesRouter({ giftCodes }));
  app.use(createAdminContentRouter({ content, settings }));
  app.use(createAdminContentHistoryRouter({ content }));
  app.use(createAdminInvestigationsRouter({ investigations, settings }));
  app.use(
    createSubmissionsRouter({
      submissions,
      submissionService,
      prompts,
      repository,
      credits,
      settings,
      rateLimits,
      investigations,
      users,
      config,
    }),
  );
  app.use(
    createPublicRouter({
      heldPrompts,
      settings,
      content,
      notify,
      rateLimits,
      config,
    }),
  );
  app.use(createSharedRouter({ repository }));
  app.use(
    "/api",
    createEvaluationRouter({
      service,
      repository,
      prompts,
      credits,
      settings,
      rateLimits,
      config,
      logger,
    }),
  );

  const staticMaxAge = config.env === "production" ? "1h" : 0;
  app.use(
    express.static(path.join(ROOT_DIR, "public"), { maxAge: staticMaxAge }),
  );

  app.use((req, res) => notFound(res, { api: req.path.startsWith("/api/") }));

  app.use((err, req, res, next) => {
    logger.error("[server] unhandled error:", err);
    if (res.headersSent) return next(err);

    const known = err instanceof AppError;
    const status = known ? err.publicStatus : 500;
    const message = known
      ? err.publicMessage
      : "Something went wrong. Please try again.";

    if (req.path.startsWith("/api/") || req.path.startsWith("/stripe/")) {
      return res.status(status).json({ error: message });
    }
    return res
      .status(status)
      .render(
        "pages/error",
        { message, user: req.user ?? null },
        (failure, html) => {
          if (failure) {
            logger.error("[server] the error page itself failed:", failure);
            return res.status(status).type("text/plain").send(message);
          }
          return res.send(html);
        },
      );
  });

  return app;
}
