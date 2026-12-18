export const EMPTY_LEDGER = Object.freeze({
  balance: 0,
  granted: 0,
  used: 0,
  submitted: 0,
});

export const EMPTY_ACTIVITY = Object.freeze({
  stored: 0,
  trashed: 0,
  lastAt: null,
  averageScore: null,
  tokens: 0,
});

export function personRow(person, { ledger, activity, link } = {}) {
  return {
    ...person,
    ...EMPTY_LEDGER,
    ...ledger,
    ...EMPTY_ACTIVITY,
    ...activity,
    outstanding: link?.kind ?? null,
    link: link?.token ?? null,
  };
}
