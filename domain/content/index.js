import { z } from "zod";

export { contentDefaults } from "./defaults.js";

const line = (max = 200) =>
  z.string().trim().min(1, "cannot be empty").max(max);

export const MAX_ENABLED_PLANS = 3;

const PLAN_LIMIT_IN_WORDS =
  ["zero", "one", "two", "three", "four", "five", "six"][MAX_ENABLED_PLANS] ??
  String(MAX_ENABLED_PLANS);

const planSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9-]{1,32}$/,
      "a plan id is lowercase letters, digits and hyphens",
    ),
  name: line(40),
  blurb: line(120),
  cents: z
    .number()
    .int("a price has to be whole cents")
    .min(0, "a price cannot be negative")
    .max(10_000_000),
  credits: z
    .number()
    .int("an allowance has to be a whole number")
    .min(0, "an allowance cannot be negative"),
  cadence: z.enum(["once", "month", "year"]),
  highlighted: z.boolean(),
  enabled: z.boolean(),
  features: z
    .array(line(120))
    .min(1, "a plan needs at least one feature")
    .max(12),
});

const questionSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9-]{1,40}$/,
      "a question id is lowercase letters, digits and hyphens",
    ),
  question: line(120),
  answer: line(500),
});

const pricingSchema = z
  .object({
    heading: line(80),
    standfirst: line(300),
    popular: line(40),
    freeCta: line(40),
    plans: z
      .array(planSchema)
      .min(1, "there has to be at least one plan")
      .max(12),
    topUp: z.object({
      credits: z.number().int().positive(),
      cents: z
        .number()
        .int("a price has to be whole cents")
        .min(0)
        .max(10_000_000, "a price has to be at most $100,000"),
      heading: line(80),
      body: line(300),
      cta: line(40),
    }),
    billing: z.object({
      heading: line(80),
      entries: z.array(questionSchema).min(1).max(12),
    }),
  })
  .superRefine((document, context) => {
    const enabled = document.plans.filter((plan) => plan.enabled);
    if (enabled.length > MAX_ENABLED_PLANS) {
      context.addIssue({
        code: "custom",
        path: ["plans"],
        message: `at most ${PLAN_LIMIT_IN_WORDS} plans can be switched on at once, and ${enabled.length} are`,
      });
    }

    const highlighted = document.plans.filter((plan) => plan.highlighted);
    if (highlighted.length !== 1) {
      context.addIssue({
        code: "custom",
        path: ["plans"],
        message: `exactly one plan is marked as most chosen, and ${highlighted.length} are`,
      });
    }
    if (highlighted.length === 1 && !highlighted[0].enabled) {
      context.addIssue({
        code: "custom",
        path: ["plans"],
        message:
          "the highlighted plan is switched off, so nothing on the page is highlighted",
      });
    }

    const ids = document.plans.map((plan) => plan.id);
    const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
    if (duplicate) {
      context.addIssue({
        code: "custom",
        path: ["plans"],
        message: `two plans share the id "${duplicate}", and a checkout will key on it`,
      });
    }

    const questions = document.billing.entries.map((entry) => entry.id);
    const repeated = questions.find(
      (id, index) => questions.indexOf(id) !== index,
    );
    if (repeated) {
      context.addIssue({
        code: "custom",
        path: ["billing"],
        message: `two questions share the id "${repeated}"`,
      });
    }
  });

const notFoundSchema = z.object({
  heading: line(80),
  body: line(300),
  cta: line(40),
  signedIn: line(80),
});

const entrySchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9-]{1,40}$/,
      "an id is lowercase letters, digits and hyphens",
    ),
  question: line(160),
  answer: line(900),
});

const footerSchema = z.object({
  heading: line(80),
  body: line(300),
  cta: line(40),
});

const questionsSchema = z
  .object({
    heading: line(80),
    standfirst: line(300),
    entries: z
      .array(entrySchema)
      .min(1, "there has to be at least one question")
      .max(40),
    footer: footerSchema,
  })
  .superRefine((document, context) => {
    const ids = document.entries.map((entry) => entry.id);
    const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
    if (duplicate) {
      context.addIssue({
        code: "custom",
        path: ["entries"],
        message: `two questions share the id "${duplicate}", and the id is what a link points at`,
      });
    }
  });

const contactSchema = z.object({
  heading: line(80),
  standfirst: line(300),
  sentHeading: line(80),
  sentBody: line(300),
  emailLabel: line(60),
  emailHelp: line(160),
  subjectLabel: line(60),
  messageLabel: line(60),
  cta: line(40),
  aside: z.object({ heading: line(80), body: line(400) }),
});

const topicSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9-]{1,40}$/,
      "an id is lowercase letters, digits and hyphens",
    ),
  title: line(80),
  body: line(900),
});

const helpSchema = z
  .object({
    heading: line(80),
    standfirst: line(300),
    contents: line(60),
    topics: z
      .array(topicSchema)
      .min(1, "there has to be at least one topic")
      .max(40),
    footer: footerSchema,
  })
  .superRefine((document, context) => {
    const ids = document.topics.map((topic) => topic.id);
    const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
    if (duplicate) {
      context.addIssue({
        code: "custom",
        path: ["topics"],
        message: `two topics share the id "${duplicate}", and the id is what the contents list links to`,
      });
    }
  });

const scoredSchema = z.object({ name: line(60), body: line(200) });

const levelSchema = z.object({
  band: line(12),
  name: line(40),
  fam: z.enum(["coral", "amber", "purple", "green"]),
  body: line(300),
});

const landingSchema = z.object({
  heading: line(80),
  standfirst: line(300),
  promptHeading: line(60),
  promptBadge: line(40),
  promptPlaceholder: line(160),
  promptCta: line(40),
  gate: z.object({
    heading: line(80),
    body: line(400),
    primary: line(40),
    secondary: line(40),
    note: line(160),
  }),
  scored: z.object({
    heading: line(80),
    note: line(80),
    items: z.array(scoredSchema).min(1, "there has to be at least one").max(16),
  }),
  levels: z.object({
    heading: line(80),
    note: line(80),
    items: z
      .array(levelSchema)
      .length(4, "there are four levels, and there are always four"),
  }),
  returns: z.object({
    heading: line(80),
    items: z.array(scoredSchema).length(3, "there are three of these"),
  }),
});

export const CONTENT_SCHEMAS = Object.freeze({
  landing: landingSchema,
  pricing: pricingSchema,
  questions: questionsSchema,
  help: helpSchema,
  contact: contactSchema,
  notFound: notFoundSchema,
});

export const CONTENT_KEYS = Object.freeze(Object.keys(CONTENT_SCHEMAS));

export const CONTENT_LABELS = Object.freeze({
  pricing: Object.freeze({
    heading: "Page heading",
    standfirst: "Opening paragraph",
    popular: "Badge on the highlighted plan",
    freeCta: "Button on a plan that costs nothing",
    plans: "Plans",
    topUp: "Top-up block",
    billing: "Billing questions",
  }),
  landing: Object.freeze({
    heading: "Page heading",
    standfirst: "Opening paragraph",
    promptHeading: "Heading over the prompt box",
    promptBadge: "Badge beside that heading",
    promptPlaceholder: "Placeholder inside the box",
    promptCta: "Button under the box",
    gate: "The panel on the right",
    scored: "What gets scored",
    levels: "How the levels work",
    returns: "What comes back",
  }),
  help: Object.freeze({
    heading: "Page heading",
    standfirst: "Opening paragraph",
    contents: "Heading over the list of links",
    topics: "Topics",
    footer: "The block at the foot of the page",
  }),
  questions: Object.freeze({
    heading: "Page heading",
    standfirst: "Opening paragraph",
    entries: "Questions",
    footer: "The block at the foot of the page",
  }),
  contact: Object.freeze({
    heading: "Page heading",
    standfirst: "Opening paragraph",
    sentHeading: "Heading after a message is sent",
    sentBody: "What it says after a message is sent",
    emailLabel: "Label on the address field",
    emailHelp: "The line under the address field",
    subjectLabel: "Label on the subject field",
    messageLabel: "Label on the message field",
    cta: "Button that sends the message",
    aside: "The panel beside the form",
  }),
  notFound: Object.freeze({
    heading: "Heading",
    body: "What it says under the heading",
    cta: "Button back to the front page",
    signedIn: "The second way out, shown only to somebody signed in",
  }),
});

export function validateContent(key, value) {
  const schema = CONTENT_SCHEMAS[key];
  if (!schema) return { ok: false, error: `${key} is not an editable page` };

  const result = schema.safeParse(value);
  if (result.success) return { ok: true, value: result.data };

  const [issue] = result.error.issues;
  const where = issue.path.join(".");
  return {
    ok: false,
    error: where ? `${where}: ${issue.message}` : issue.message,
  };
}
