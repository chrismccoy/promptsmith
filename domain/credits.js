import { AppError } from "../lib/errors.js";

export const CREDIT_REASONS = Object.freeze([
  "signup",
  "admin_grant",
  "analysis",
  "refund",
  "admin_adjust",
  "gift",
  "subscription",
  "top_up",
  "subscription_refund",
]);

export const ANALYSIS_COST = 1;

export class InsufficientCreditsError extends AppError {
  constructor(message) {
    super(message, {
      publicStatus: 402,
      publicMessage:
        "You are out of credits. Buy more, redeem a gift code, or ask an administrator.",
    });
    this.name = "InsufficientCreditsError";
  }
}
