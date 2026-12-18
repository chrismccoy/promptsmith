import { formatPrice } from "../lib/format.js";
import { MAX_SUBJECT, MAX_MESSAGE } from "../domain/contact.js";
import { MAX_ENABLED_PLANS } from "../domain/content/index.js";
import { purchasable } from "../domain/billing.js";

export function publicPage(
  key,
  document,
  { maxPromptChars = 0, canSubscribe = false } = {},
) {
  if (key === "landing") {
    return {
      template: "pages/landing",
      locals: { content: document, error: null, typed: "", maxPromptChars },
    };
  }
  if (key === "pricing") {
    return {
      template: "pages/pricing",
      locals: {
        plans: document.plans.filter((plan) => plan.enabled),
        maxPlans: MAX_ENABLED_PLANS,
        canSubscribe,
        canBuyCredits: false,
        purchasable,
        formatPrice,
        content: document,
      },
    };
  }
  if (key === "questions") {
    return {
      template: "pages/questions",
      locals: { questions: document.entries, content: document },
    };
  }
  if (key === "help") {
    return {
      template: "pages/help",
      locals: { topics: document.topics, content: document },
    };
  }
  if (key === "contact") {
    return {
      template: "pages/contact",
      locals: {
        content: document,
        error: null,
        sent: null,
        retryAfter: null,
        typed: { email: "", subject: "", message: "" },
        limits: { subject: MAX_SUBJECT, message: MAX_MESSAGE },
      },
    };
  }
  return null;
}
