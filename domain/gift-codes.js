import { z } from "zod";
import { toSqliteDatetime } from "../lib/sqlite-time.js";

export const GRANT_KINDS = Object.freeze(["credits"]);

const CODE_MIN = 4;
const CODE_MAX = 32;

export function normaliseCode(text) {
  return String(text ?? "")
    .trim()
    .toUpperCase();
}

const schema = z.object({
  code: z
    .string()
    .min(CODE_MIN, `A code must be at least ${CODE_MIN} characters.`)
    .max(CODE_MAX, `A code must be at most ${CODE_MAX} characters.`)
    .regex(/^[A-Z0-9-]+$/, "A code may use letters, numbers and hyphens only."),
  grant_kind: z.enum(GRANT_KINDS),
  grant_amount: z
    .number("An amount must be a whole number above zero.")
    .int("An amount must be a whole number above zero.")
    .positive("An amount must be a whole number above zero."),
  max_redemptions: z
    .number("A redemption limit must be a whole number above zero, or empty.")
    .int("A redemption limit must be a whole number above zero, or empty.")
    .positive("A redemption limit must be a whole number above zero, or empty.")
    .nullable(),
  expires_at: z.string().nullable(),
  disabled_at: z.string().nullable(),
});

export function validateGiftCode(body, now = () => new Date()) {
  const rawExpiry = String(body?.expires_at ?? "").trim();
  let expiresAt = null;
  if (rawExpiry) {
    const parsed = new Date(`${rawExpiry}T23:59:59Z`);
    if (Number.isNaN(parsed.getTime())) {
      return {
        ok: false,
        error: "An expiry must be a date, or empty for never.",
      };
    }
    expiresAt = toSqliteDatetime(parsed);
  }

  const limit = String(body?.max_redemptions ?? "").trim();
  const amount = String(body?.grant_amount ?? "").trim();

  const checked = schema.safeParse({
    code: normaliseCode(body?.code),
    grant_kind: String(body?.grant_kind ?? "credits"),
    grant_amount: amount === "" ? Number.NaN : Number(amount),
    max_redemptions: limit === "" ? null : Number(limit),
    expires_at: expiresAt,
    disabled_at: body?.enabled ? null : toSqliteDatetime(now()),
  });

  if (!checked.success) {
    return {
      ok: false,
      error:
        checked.error.issues[0]?.message ?? "That code could not be saved.",
    };
  }
  return { ok: true, value: checked.data };
}
