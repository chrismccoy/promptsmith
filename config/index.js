import path from "node:path";
import dotenv from "dotenv";
import { ROOT_DIR } from "../lib/root.js";
import { OPENAI_MODELS } from "../domain/models.js";

function envInt(value, fallback, { min = 1 } = {}) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed >= min ? parsed : fallback;
}

export const REASONING_EFFORTS = Object.freeze([
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

function envOneOf(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function deepFreeze(value) {
  for (const key of Object.keys(value)) {
    if (value[key] && typeof value[key] === "object") deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function trustSetting(value) {
  if (value === undefined || value === "") return false;
  if (value === "true") return true;
  if (value === "false") return false;
  return /^\d+$/.test(value) ? Number(value) : value;
}

function mailSwitch(...values) {
  return (values.find((value) => value !== undefined) ?? "true") !== "false";
}

export function createConfig(env = process.env) {
  if (env === process.env) dotenv.config({ quiet: true });

  const publicUrl = (env.PUBLIC_URL ?? "").replace(/\/+$/, "") || null;
  if ((env.NODE_ENV ?? "development") === "production" && !publicUrl) {
    throw new Error("PUBLIC_URL must be set when NODE_ENV is production.");
  }

  return deepFreeze({
    env: env.NODE_ENV ?? "development",
    port: envInt(env.PORT, 3000),

    host: env.HOST ?? "127.0.0.1",

    trustProxy: trustSetting(env.TRUST_PROXY),

    publicUrl,

    allowPasswordReset: (env.ALLOW_PASSWORD_RESET ?? "false") === "true",

    openai: {
      apiKey: env.OPENAI_API_KEY ?? "",
      model: envOneOf(env.OPENAI_MODEL, OPENAI_MODELS, "gpt-6-luna"),
      reasoningEffort: envOneOf(
        env.OPENAI_REASONING_EFFORT,
        REASONING_EFFORTS,
        "medium",
      ),
      baseURL: env.OPENAI_BASE_URL ?? undefined,
      timeoutMs: envInt(env.OPENAI_TIMEOUT_MS, 120_000),
      maxRetries: envInt(env.OPENAI_MAX_RETRIES, 1, { min: 0 }),
    },

    mail: {
      enabled: (env.MAIL_ENABLED ?? "false") === "true",
      host: env.SMTP_HOST ?? "",
      port: envInt(env.SMTP_PORT, 587),
      secure: (env.SMTP_SECURE ?? "false") === "true",
      user: env.SMTP_USER ?? "",
      pass: env.SMTP_PASS ?? "",
      rejectUnauthorized: (env.SMTP_REJECT_UNAUTHORIZED ?? "true") !== "false",
      from: env.MAIL_FROM ?? "",
      fromName: env.MAIL_FROM_NAME ?? "",
      credentials: mailSwitch(env.MAIL_CREDENTIALS, env.MAIL_INVITES),
      operator: env.MAIL_OPERATOR ?? "",
      analysis: mailSwitch(env.MAIL_ANALYSIS, env.MAIL_ANALYSIS_READY),
      payments: mailSwitch(env.MAIL_PAYMENTS),
    },

    payments: {
      enabled: (env.STRIPE_ENABLED ?? "false") === "true",
      secretKey: env.STRIPE_SECRET_KEY ?? "",
      webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? "",
      apiVersion: env.STRIPE_API_VERSION || undefined,
    },

    rateLimit: {
      windowMs: envInt(env.RATE_LIMIT_WINDOW_MS, 60_000),
      maxPerWindow: envInt(env.RATE_LIMIT_MAX, 10),
    },

    session: {
      days: envInt(env.SESSION_DAYS, 30),
      cookieSecure: (env.COOKIE_SECURE ?? "true") !== "false",
    },

    limits: {
      itemsPerPage: envInt(env.ITEMS_PER_PAGE, 20),
      maxPromptChars: envInt(env.MAX_PROMPT_CHARS, 20_000),
      minPromptChars: envInt(env.MIN_PROMPT_CHARS, 1),
      maxBodyBytes: env.MAX_BODY_BYTES ?? "256kb",
    },

    db: {
      file: path.resolve(ROOT_DIR, env.DATABASE_PATH ?? "./data/app.sqlite"),
    },
  });
}

export const config = createConfig();
