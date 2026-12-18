import { z } from "zod";

import { OPENAI_MODELS } from "./models.js";

export const SETTING_SCHEMAS = Object.freeze({
  open_signups: z.boolean(),
  allow_password_reset: z.boolean(),
  signup_credits: z.number().int().min(0),
  max_prompt_chars: z.number().int().positive(),
  rate_limit_window_ms: z.number().int().positive(),
  rate_limit_max: z.number().int().positive(),
  openai_model: z.enum(OPENAI_MODELS),
  items_per_page: z.number().int().min(5).max(200),
  login_attempts: z.number().int().min(3).max(100),
  login_window_ms: z.number().int().min(60_000),
  password_token_days: z.number().int().min(1).max(90),
  contact_rate_max: z.number().int().min(1).max(100),
  contact_rate_window_ms: z.number().int().min(60_000),
  reset_attempts: z.number().int().min(1).max(100),
  reset_window_ms: z.number().int().min(60_000),
  gift_attempts: z.number().int().min(1).max(100),
  gift_window_ms: z.number().int().min(60_000),
  maintenance_mode: z.boolean(),
  maintenance_message: z.string().min(1).max(300),
  payments_live: z.boolean(),
  mail_enabled: z.boolean(),
  mail_credentials: z.boolean(),
  mail_analysis: z.boolean(),
  mail_payments: z.boolean(),
  mail_operator: z.union([z.literal(""), z.email()]),
  mail_from: z.union([z.literal(""), z.email()]),
  mail_from_name: z
    .string()
    .max(80)
    .regex(/^[^\r\n]*$/, "The sender name cannot contain a line break."),
  checkout_mode: z.enum(["hosted"]),
});

export const SETTING_INPUTS = Object.freeze({
  open_signups: "boolean",
  allow_password_reset: "boolean",
  signup_credits: "number",
  max_prompt_chars: "number",
  rate_limit_window_ms: "number",
  rate_limit_max: "number",
  openai_model: "choice",
  items_per_page: "number",
  login_attempts: "number",
  login_window_ms: "number",
  password_token_days: "number",
  contact_rate_max: "number",
  contact_rate_window_ms: "number",
  reset_attempts: "number",
  reset_window_ms: "number",
  gift_attempts: "number",
  gift_window_ms: "number",
  maintenance_mode: "boolean",
  maintenance_message: "string",
  payments_live: "boolean",
  checkout_mode: "choice",
  mail_enabled: "boolean",
  mail_credentials: "boolean",
  mail_analysis: "boolean",
  mail_payments: "boolean",
  mail_operator: "string",
  mail_from: "string",
  mail_from_name: "string",
});

export const SETTING_KEYS = Object.freeze(Object.keys(SETTING_SCHEMAS));

export function defaultSettings(config) {
  return {
    open_signups: false,
    allow_password_reset: config.allowPasswordReset,
    signup_credits: 0,
    max_prompt_chars: config.limits.maxPromptChars,
    rate_limit_window_ms: config.rateLimit.windowMs,
    rate_limit_max: config.rateLimit.maxPerWindow,
    openai_model: config.openai.model,
    items_per_page: config.limits.itemsPerPage,
    login_attempts: 10,
    login_window_ms: 15 * 60 * 1000,
    password_token_days: 7,
    contact_rate_max: 5,
    contact_rate_window_ms: 60 * 60 * 1000,
    reset_attempts: 5,
    reset_window_ms: 60 * 60 * 1000,
    gift_attempts: 10,
    gift_window_ms: 15 * 60 * 1000,
    maintenance_mode: false,
    maintenance_message:
      "We are making a short change and will be back shortly. Nothing of yours has been lost.",
    payments_live: false,
    checkout_mode: "hosted",
    mail_enabled: config.mail.enabled,
    mail_credentials: config.mail.credentials,
    mail_analysis: config.mail.analysis,
    mail_payments: config.mail.payments,
    mail_operator: config.mail.operator ?? "",
    mail_from: config.mail.from ?? "",
    mail_from_name: config.mail.fromName ?? "",
  };
}

export function readSettingField(key, body) {
  switch (SETTING_INPUTS[key]) {
    case "boolean":
      return key in body;
    case "number": {
      const raw = String(body[key] ?? "").trim();
      return raw === "" ? Number.NaN : Number(raw);
    }
    case "choice":
      return String(body[key] ?? "");
    default:
      return String(body[key] ?? "");
  }
}

export function createSettingsService({ repository, config }) {
  function all() {
    const resolved = defaultSettings(config);
    for (const [key, value] of Object.entries(repository.readAll())) {
      const schema = SETTING_SCHEMAS[key];
      if (!schema) continue;
      const checked = schema.safeParse(value);
      if (checked.success) resolved[key] = checked.data;
    }
    return resolved;
  }

  function get(key) {
    return all()[key];
  }

  function set(key, value, updatedBy) {
    const schema = SETTING_SCHEMAS[key];
    if (!schema) throw new Error(`unknown setting: ${key}`);

    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new Error(
        `${key}: ${parsed.error.issues[0]?.message ?? "invalid value"}`,
      );
    }
    repository.write(key, parsed.data, updatedBy);
  }

  function setAll(body, updatedBy) {
    const parsed = {};
    for (const [key, schema] of Object.entries(SETTING_SCHEMAS)) {
      const checked = schema.safeParse(readSettingField(key, body));
      if (!checked.success) {
        return {
          ok: false,
          error: `${key}: ${checked.error.issues[0]?.message ?? "invalid value"}`,
        };
      }
      parsed[key] = checked.data;
    }

    repository.writeAll(parsed, updatedBy);
    return { ok: true };
  }

  return { all, get, set, setAll };
}
