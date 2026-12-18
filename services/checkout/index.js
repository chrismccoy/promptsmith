import { hostedDriver } from "./hosted.js";

const DRIVERS = Object.freeze({ hosted: hostedDriver });

export function createCheckout({ stripe, settings, logger }) {
  function driver() {
    const mode = settings.get("checkout_mode");
    const make = DRIVERS[mode];
    if (!make) {
      logger.warn(
        `Unknown checkout_mode "${mode}" - falling back to the hosted driver.`,
      );
      return DRIVERS.hosted({ stripe });
    }
    return make({ stripe });
  }

  return {
    startSubscription: (user, plan, where) =>
      driver().startSubscription(user, plan, where),
    startTopUp: (user, topUp, where) => driver().startTopUp(user, topUp, where),
    changePlan: (user, plan, how) => driver().changePlan(user, plan, how),
    refund: (payment, cents, options) =>
      driver().refund(payment, cents, options),
    openPortal: (where) => driver().openPortal(where),
    invoiceUrl: (invoiceId) => driver().invoiceUrl(invoiceId),
  };
}
