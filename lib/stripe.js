import Stripe from "stripe";

export function createStripeClient({ config, logger }) {
  const { enabled, secretKey, apiVersion } = config.payments;
  if (!enabled) return null;

  if (!secretKey) {
    logger.warn(
      "STRIPE_ENABLED is true but STRIPE_SECRET_KEY is not set - payments stay off.",
    );
    return null;
  }

  return new Stripe(secretKey, apiVersion ? { apiVersion } : {});
}
