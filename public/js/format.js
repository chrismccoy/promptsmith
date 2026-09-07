export const MARKET = Object.freeze({
  locale: 'en-US',
  symbol: '$',
  currency: 'usd',
});

export const DISPLAY_LOCALE = MARKET.locale;

export function formatCount(value) {
  return value.toLocaleString(DISPLAY_LOCALE);
}
