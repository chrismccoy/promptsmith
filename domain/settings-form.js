import { OPENAI_MODELS } from "./models.js";

export const SETTING_LABELS = Object.freeze({
  open_signups: {
    group: "access",
    label: "Open signups",
    help: "Anyone can create an account. Off means the signup page is not there at all.",
  },
  allow_password_reset: {
    group: "access",
    label: "Allow password reset",
    help: "Lets somebody ask for their own reset link from the sign-in page. An administrator can always issue one from a user page, whichever way this is set. Not offered to administrator accounts, and not shown at all unless mail can send.",
  },
  signup_credits: {
    group: "access",
    label: "Starting credits",
    help: "Granted to each account as it registers.",
  },
  max_prompt_chars: {
    group: "limits",
    label: "Longest prompt",
    help: "Characters. Enforced by the server and published to the browser.",
  },
  rate_limit_window_ms: {
    group: "limits",
    label: "Rate limit window",
    help: "Milliseconds each evaluation window covers.",
  },
  rate_limit_max: {
    group: "limits",
    label: "Evaluations per window",
    help: "How many an account may submit before waiting. The same ceiling applies to the dashboard and to the API.",
  },
  openai_model: {
    group: "model",
    label: "Model",
    help: "Which model reviews a prompt. Never sent to the browser.",
    choices: OPENAI_MODELS.map((model) => ({ value: model, label: model })),
  },
  items_per_page: {
    group: "limits",
    label: "Rows per page",
    help: "How many reviews the history and trash pages show at a time.",
  },
  login_attempts: {
    group: "access",
    label: "Sign-in attempts",
    help: "How many tries one address and email get before waiting.",
  },
  login_window_ms: {
    group: "access",
    label: "Sign-in window",
    help: "Milliseconds each sign-in window covers.",
  },
  password_token_days: {
    group: "access",
    label: "Invite and reset link life",
    help: "Days an invite or password-reset link stays usable.",
  },
  maintenance_mode: {
    group: "service",
    label: "Maintenance mode",
    help: "Show every visitor a maintenance page. Administrators keep full access, and sign-in stays open so you can turn it off again.",
  },
  contact_rate_max: {
    group: "limits",
    label: "Contact messages per window",
    help: "How many messages one address may send through the contact form.",
  },
  contact_rate_window_ms: {
    group: "limits",
    label: "Contact window (ms)",
    help: "How long that ceiling applies for. At least a minute.",
  },
  reset_attempts: {
    group: "limits",
    label: "Reset requests per window",
    help: "How many reset links one address may ask for before waiting. Each one sends an email and cancels the link issued before it.",
  },
  reset_window_ms: {
    group: "limits",
    label: "Reset window (ms)",
    help: "How long that ceiling applies for. At least a minute.",
  },
  gift_attempts: {
    group: "limits",
    label: "Gift-code attempts per window",
    help: "How many codes one account may try before waiting. A code that can be said out loud can be guessed.",
  },
  gift_window_ms: {
    group: "limits",
    label: "Gift-code window (ms)",
    help: "How long that ceiling applies for. At least a minute.",
  },
  maintenance_message: {
    group: "service",
    label: "What the maintenance page says",
    help: "Shown as typed. Say what is happening and, if you can, roughly how long.",
  },
  payments_live: {
    group: "service",
    label: "Take payments",
    help: "Off means no plan can be subscribed to and the pricing page sends people to sign up instead. Anyone already subscribed keeps their plan, keeps renewing, and can still cancel.",
  },
  checkout_mode: {
    group: "service",
    label: "Checkout",
    help: "Where somebody enters their card. Stripe-hosted keeps card details off this server entirely.",
    choices: [{ value: "hosted", label: "Stripe-hosted" }],
  },
  mail_enabled: {
    group: "mail",
    label: "Send mail",
    help: "Switching this off stops every message at once. Switching it back on needs a restart: the connection to the mail server is made at startup from the environment, so a deployment that booted silent has nothing to wake up.",
  },
  mail_credentials: {
    group: "mail",
    label: "Invites and password resets",
    help: "One switch for both: each hands somebody a single-use link so an administrator never holds their password. Off means an invited account has no way to set one.",
  },
  mail_analysis: {
    group: "mail",
    label: "Analysis results",
    help: "Both outcomes of a background reading: the result, and the notice that says it failed and the credit came back.",
  },
  mail_payments: {
    group: "mail",
    label: "Payment mail",
    help: "Receipts, failed charges, and refund decisions. Separate from the others so a deployment can be quiet about readings and still confirm a charge.",
  },
  mail_from: {
    group: "mail",
    label: "Who mail comes from",
    help: "The address every message is sent as. Leave it empty and nothing goes out, because a message with a blank sender is refused by the receiving server anyway.",
    optional: true,
  },
  mail_from_name: {
    group: "mail",
    label: "What that address is called",
    help: "Shown in front of the address, so a message arrives from a name rather than from a bare mailbox. Leave it empty for the address on its own.",
    optional: true,
  },
  mail_operator: {
    group: "mail",
    label: "Where the contact form goes",
    help: "One address. Leave it empty and the contact page is not served at all, because a form that collects a stranger question and drops it is worse than a page that says this way is unavailable.",
    optional: true,
  },
});

export function carriedSettings(values, group) {
  return Object.entries(values)
    .filter(([key]) => key in SETTING_LABELS)
    .filter(([key]) => SETTING_LABELS[key].group !== group)
    .filter(([, value]) => value !== false)
    .map(([key, value]) => ({
      name: key,
      value: value === true ? "on" : String(value),
    }));
}

export const SETTING_GROUPS = Object.freeze([
  { key: "access", title: "Access", icon: "users" },
  { key: "limits", title: "Limits", icon: "gauge" },
  { key: "model", title: "Model", icon: "cog" },
  { key: "mail", title: "Mail", icon: "mail" },
  { key: "service", title: "Service", icon: "warn" },
]);
