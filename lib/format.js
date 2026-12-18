export { DISPLAY_LOCALE, MARKET, formatCount } from "../public/js/format.js";

import { MARKET } from "../public/js/format.js";

export function formatPrice(cents) {
  const amount =
    cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
  return `${MARKET.symbol}${amount}`;
}
