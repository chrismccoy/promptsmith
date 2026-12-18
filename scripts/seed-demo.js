import { rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { config } from "../config/index.js";
import { openDatabase } from "../db/database.js";
import { createUsersRepository } from "../db/users.repository.js";
import { createCreditsRepository } from "../db/credits.repository.js";
import { createEvaluationsRepository } from "../db/evaluations.repository.js";
import { createPromptsRepository } from "../db/prompts.repository.js";
import { createSubmissionsRepository } from "../db/submissions.repository.js";
import { createGiftCodesRepository } from "../db/gift-codes.repository.js";
import { createBillingRepository } from "../db/billing.repository.js";
import { createRefundsRepository } from "../db/refunds.repository.js";
import { createInvestigationsRepository } from "../db/investigations.repository.js";
import { createSettingsRepository } from "../db/settings.repository.js";
import { hashPassword } from "../lib/password.js";
import { DIMENSIONS } from "../domain/taxonomy.js";
import { gradeEvaluation } from "../domain/grading.js";
import { PLANS, TOP_UP } from "../domain/content/defaults.js";
import { PEOPLE, PROMPT_BODIES, REVIEWS, GIFT_CODES } from "./seed-data.js";

export const DEMO_PASSWORD = "promptsmith";

const DAY_MS = 24 * 60 * 60 * 1000;

const BACKDATED = Object.freeze({
  users: "created_at",
  evaluations: "created_at",
  credit_ledger: "created_at",
  prompts: "created_at",
  submissions: "created_at",
  gift_codes: "created_at",
  payments: "created_at",
  refund_requests: "created_at",
});

export function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function daysAgo(now, days) {
  return new Date(now.getTime() - days * DAY_MS)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

export function backdate(db, table, id, at) {
  const column = Object.hasOwn(BACKDATED, table) ? BACKDATED[table] : undefined;
  if (!column) throw new Error(`seed-demo does not backdate ${table}`);
  db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).run(at, id);
}

export function makeRecord({ score, name, random }) {
  const spread = (index) => {
    const jitter = (random() - 0.5) * 1.4;
    return Math.min(10, Math.max(1, Math.round((score + jitter) * 10) / 10));
  };

  const dimensions = DIMENSIONS.map((dimension, index) => {
    const unjudgeable = score < 4 && index === 2;
    return {
      key: dimension.key,
      name: dimension.name,
      score: unjudgeable ? 1 : spread(index),
      level: unjudgeable ? "N/A" : "Advanced",
      evidence: unjudgeable
        ? "The prompt takes no input, so there is nothing to delimit."
        : `"${name}" states this explicitly in its own section.`,
      explanation: `What the prompt does about ${dimension.name.toLowerCase()}.`,
      improvement: `Name the rule rather than implying it, and say what happens when it is broken.`,
    };
  });

  const overall = {
    score,
    tier: "Advanced",
    summary: `${name}: scored across eight dimensions, with the output contract carrying most of the weight.`,
  };

  return {
    ...{ dimensions },
    overall: gradeEvaluation(overall),
    strengths: [
      {
        label: "Named single-purpose sections",
        evidence: "ROLE, INPUT and CONSTRAINTS each hold one responsibility.",
        why: "A reader can find the rule that governs a decision without reading the whole prompt.",
      },
    ],
    risks: [
      {
        label: "Unbounded repair loop",
        risk: "Retrying is asked for without a maximum.",
        failure_scenario:
          "A permanently malformed input retries until the context window is gone.",
      },
    ],
    top_improvement: {
      label: "Bound the repair loop",
      edit: "Replace the open retry with a cap and a terminal state.",
      before: "If validation fails, try again.",
      after:
        'If validation fails, retry at most twice, then return {"error":"validation_failed"}.',
    },
    structural_risks:
      score < 5
        ? [
            {
              kind: "injection",
              quote: "Answer the user: {{input}}",
              note: "The prompt embeds user text without paired markers.",
            },
          ]
        : [],
  };
}

export async function seedDemo({
  db,
  now = new Date(),
  password = DEMO_PASSWORD,
  seed = 0x5eed,
} = {}) {
  const existing = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  if (existing > 0) {
    throw new Error(
      `database already holds ${existing} account(s); seed a fresh one instead`,
    );
  }

  const random = makeRandom(seed);
  const users = createUsersRepository(db);
  const credits = createCreditsRepository(db);
  const evaluations = createEvaluationsRepository(db);
  const prompts = createPromptsRepository(db);
  const submissions = createSubmissionsRepository(db);
  const giftCodes = createGiftCodesRepository(db);
  const billing = createBillingRepository(db);
  const refunds = createRefundsRepository(db);
  const investigations = createInvestigationsRepository(db);
  const settings = createSettingsRepository(db);

  const passwordHash = await hashPassword(password);
  return db.transaction(() => {
    const summary = {
      accounts: 0,
      evaluations: 0,
      prompts: 0,
      submissions: 0,
      payments: 0,
    };

    const person = {};
    for (const entry of PEOPLE) {
      const id = users.insertUser({
        email: entry.email,
        passwordHash,
        role: entry.role,
      });
      backdate(db, "users", id, daysAgo(now, entry.joined));
      person[entry.key] = { ...entry, id };
      summary.accounts += 1;
    }

    for (const key of Object.keys(person)) {
      const id = credits.grant(person[key].id, 3, "signup");
      backdate(db, "credit_ledger", id, daysAgo(now, person[key].joined));
    }

    settings.write("payments_live", true, person.admin.id);

    const saved = {};
    const libraries = {
      admin: [2, 3, 5, 7],
      dana: [0, 1, 5, 7],
      samir: [0, 3],
      mo: [1, 6],
      iris: [0, 4],
      lex: [4],
    };
    for (const [key, indexes] of Object.entries(libraries)) {
      saved[key] = {};
      for (const index of indexes) {
        const entry = PROMPT_BODIES[index];
        const publicId = prompts.create(person[key].id, {
          name: entry.name,
          body: entry.body,
        });
        const id = prompts.findIdByPublicId(publicId);
        backdate(db, "prompts", id, daysAgo(now, person[key].joined - 2));
        saved[key][index] = id;
        summary.prompts += 1;
      }
    }

    const plan = Object.fromEntries(PLANS.map((entry) => [entry.id, entry]));
    const subscriptions = [
      {
        key: "admin",
        planId: "pro",
        stripeId: "sub_seed_admin",
        invoices: [58, 28, 1],
        renews: -12,
        cancelling: 0,
      },
      {
        key: "dana",
        planId: "pro",
        stripeId: "sub_seed_dana",
        invoices: [62, 32, 2],
        renews: -11,
        cancelling: 0,
      },
      {
        key: "samir",
        planId: "team",
        stripeId: "sub_seed_samir",
        invoices: [36, 6],
        renews: -6,
        cancelling: 1,
      },
    ];
    const payments = {};
    for (const entry of subscriptions) {
      const owner = person[entry.key];
      const chosen = plan[entry.planId];
      users.setStripeCustomer(owner.id, `cus_seed_${entry.key}`);
      billing.upsertSubscription({
        user_id: owner.id,
        plan_id: chosen.id,
        cents: chosen.cents,
        cadence: chosen.cadence,
        credits: chosen.credits,
        stripe_subscription_id: entry.stripeId,
        status: "active",
        current_period_end: daysAgo(now, entry.renews),
        cancel_at_period_end: entry.cancelling,
        pending_plan_id: null,
      });
      const subscription = billing.subscriptionFor(owner.id);
      payments[entry.key] = [];
      entry.invoices.forEach((days, index) => {
        const paymentId = billing.recordPayment({
          user_id: owner.id,
          subscription_id: subscription.id,
          kind: "subscription",
          stripe_invoice_id: `in_seed_${entry.key}_${index}`,
          stripe_payment_intent_id: `pi_seed_${entry.key}_${index}`,
          cents: chosen.cents,
          credits: chosen.credits,
        });
        backdate(db, "payments", paymentId, daysAgo(now, days));
        const ledgerId = credits.grant(
          owner.id,
          chosen.credits,
          "subscription",
        );
        backdate(db, "credit_ledger", ledgerId, daysAgo(now, days));
        payments[entry.key].push(paymentId);
        summary.payments += 1;
      });
    }

    users.setStripeCustomer(person.iris.id, "cus_seed_iris");
    const topUpId = billing.recordPayment({
      user_id: person.iris.id,
      subscription_id: null,
      kind: "top_up",
      stripe_invoice_id: "in_seed_iris_topup",
      stripe_payment_intent_id: "pi_seed_iris_topup",
      cents: TOP_UP.cents,
      credits: TOP_UP.credits,
    });
    backdate(db, "payments", topUpId, daysAgo(now, 5));
    backdate(
      db,
      "credit_ledger",
      credits.grant(person.iris.id, TOP_UP.credits, "top_up"),
      daysAgo(now, 5),
    );
    summary.payments += 1;

    backdate(
      db,
      "credit_ledger",
      credits.grant(person.admin.id, 50, "admin_grant"),
      daysAgo(now, 60),
    );
    backdate(
      db,
      "credit_ledger",
      credits.grant(person.mo.id, 10, "admin_grant"),
      daysAgo(now, 39),
    );

    const codes = {};
    for (const entry of GIFT_CODES) {
      const id = giftCodes.create(
        {
          code: entry.code,
          grant_kind: entry.grant_kind,
          grant_amount: entry.grant_amount,
          max_redemptions: entry.max_redemptions,
          expires_at: entry.expired ? daysAgo(now, 9) : null,
          disabled_at: entry.disabled ? daysAgo(now, 3) : null,
        },
        person.admin.id,
      );
      backdate(db, "gift_codes", id, daysAgo(now, 45));
      codes[entry.code] = giftCodes.findByCode(entry.code);
    }
    for (const [key, code] of [
      ["mo", "WELCOME25"],
      ["dana", "LAUNCH50"],
      ["iris", "LAUNCH50"],
    ]) {
      const found = codes[code];
      const ledgerId = credits.grant(
        person[key].id,
        found.grant_amount,
        "gift",
      );
      giftCodes.recordRedemption(found.id, person[key].id, ledgerId);
      backdate(db, "credit_ledger", ledgerId, daysAgo(now, 20));
    }

    const written = {};
    for (const [key, list] of Object.entries(REVIEWS)) {
      written[key] = [];
      let previous = null;
      for (const review of list) {
        const source = PROMPT_BODIES[review.prompt];
        const record = makeRecord({
          score: review.score,
          name: source.name,
          random,
        });
        const entryId = credits.reserve(person[key].id);
        const id = evaluations.insertEvaluation(
          source.body,
          record,
          person[key].id,
          {
            model: "gpt-5-mini",
            input_tokens: 900 + Math.floor(random() * 700),
            output_tokens: 400,
          },
          review.chain ? previous : null,
          saved[key]?.[review.prompt] ?? null,
        );
        credits.settle(entryId, id);
        backdate(db, "evaluations", id, daysAgo(now, review.days));
        backdate(db, "credit_ledger", entryId, daysAgo(now, review.days));
        if (review.shared) evaluations.shareEvaluation(id);
        if (review.trashed) evaluations.trashEvaluation(id);
        written[key].push(id);
        previous = id;
        summary.evaluations += 1;
      }
    }

    const finished = submissions.create({
      userId: person.dana.id,
      prompt: PROMPT_BODIES[5].body,
      promptId: saved.dana[5],
      ledgerId: null,
    });
    submissions.markDone(finished.id, written.dana.at(-1));
    backdate(db, "submissions", finished.id, daysAgo(now, 2));
    summary.submissions += 1;

    const reserved = credits.reserve(person.mo.id);
    const failed = submissions.create({
      userId: person.mo.id,
      prompt: PROMPT_BODIES[3].body,
      ledgerId: reserved,
    });
    submissions.markFailed(
      failed.id,
      "The provider refused the request: model overloaded.",
    );
    backdate(
      db,
      "credit_ledger",
      credits.refund(person.mo.id, reserved),
      daysAgo(now, 11),
    );
    backdate(db, "submissions", failed.id, daysAgo(now, 11));
    summary.submissions += 1;

    const adminDone = submissions.create({
      userId: person.admin.id,
      prompt: PROMPT_BODIES[7].body,
      promptId: saved.admin[7],
      ledgerId: null,
    });
    submissions.markDone(adminDone.id, written.admin.at(-1));
    backdate(db, "submissions", adminDone.id, daysAgo(now, 4));
    summary.submissions += 1;

    const waiting = submissions.create({
      userId: person.iris.id,
      prompt: PROMPT_BODIES[7].body,
      ledgerId: credits.reserve(person.iris.id),
    });
    backdate(db, "submissions", waiting.id, daysAgo(now, 0));
    summary.submissions += 1;

    backdate(
      db,
      "credit_ledger",
      credits.adjust(
        person.mo.id,
        -2,
        "Duplicate grant on 4 August, corrected.",
      ),
      daysAgo(now, 26),
    );

    const pending = refunds.create({
      userId: person.iris.id,
      paymentId: topUpId,
      reason: "I bought these by mistake, I meant to subscribe instead.",
    });
    backdate(db, "refund_requests", pending, daysAgo(now, 1));

    const settled = refunds.create({
      userId: person.dana.id,
      paymentId: payments.dana.at(-1),
      reason: "Charged again after I meant to cancel.",
    });
    refunds.decide(settled, {
      status: "approved",
      note: "Charged four days after the cancellation request. Refunded in full.",
      decidedBy: person.admin.id,
      stripeRefundId: "re_seed_dana",
    });
    billing.setRefunded(payments.dana.at(-1), plan.pro.cents);
    credits.clawback(
      person.dana.id,
      plan.pro.credits,
      "subscription_refund",
      "Refund of in_seed_dana_2.",
    );
    backdate(db, "refund_requests", settled, daysAgo(now, 4));

    investigations.open({
      subjectId: person.mo.id,
      openedBy: person.admin.id,
      category: "support",
      note: "Asked us to look at a submission that never finished. Read the queue only.",
      hours: -30,
    });

    return summary;
  })();
}

export function removeDatabaseFiles(file) {
  for (const path of [file, `${file}-wal`, `${file}-shm`])
    rmSync(path, { force: true });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const fresh = process.argv.includes("--fresh");
  const file = config.db.file;

  if (fresh) {
    removeDatabaseFiles(file);
    console.log(`Removed ${file}`);
  }

  const db = openDatabase(file);
  try {
    const summary = await seedDemo({ db });
    console.log(`Seeded ${file}`);
    for (const [kind, count] of Object.entries(summary))
      console.log(`  ${count} ${kind}`);
    console.log("");
    console.log(
      `Sign in as ${PEOPLE[0].email} with the password "${DEMO_PASSWORD}".`,
    );
    console.log(
      `Members: ${PEOPLE.slice(1)
        .map((entry) => entry.email)
        .join(", ")} (same password).`,
    );
  } catch (error) {
    console.error(`seed-demo: ${error.message}`);
    console.error("Pass --fresh to rebuild the database from empty.");
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
