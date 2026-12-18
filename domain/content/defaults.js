import { formatPrice } from "../../lib/format.js";

export const PLANS = Object.freeze([
  Object.freeze({
    id: "free",
    name: "Free",
    blurb: "Enough to judge it.",
    cents: 0,
    credits: 3,
    cadence: "once",
    highlighted: false,
    features: Object.freeze([
      "3 evaluations",
      "All eight dimensions",
      "Prompt library",
      "Results kept",
    ]),
  }),
  Object.freeze({
    id: "pro",
    name: "Pro",
    blurb: "Prompts every day.",
    cents: 1900,
    credits: 200,
    cadence: "month",
    highlighted: true,
    features: Object.freeze([
      "200 evaluations a month",
      "Revision chains",
      "Share links, JSON and Markdown",
      "Unused credits roll over",
    ]),
  }),
  Object.freeze({
    id: "team",
    name: "Team",
    blurb: "One standard, many hands.",
    cents: 4900,
    credits: 1000,
    cadence: "month",
    highlighted: false,
    features: Object.freeze([
      "1,000 evaluations a month",
      "Everything in Pro",
      "Admin dashboard and usage",
      "Priority support",
    ]),
  }),
]);

export const TOP_UP = Object.freeze({ credits: 100, cents: 1200 });

export const QUESTIONS = Object.freeze([
  Object.freeze({
    id: "what-is-scored",
    question: "What does an evaluation actually look at?",
    answer:
      "Eight dimensions: structure, constraint design, input handling, the output contract, scale coherence, examples and verification, failure-mode coverage, and efficiency. Each is scored from 1 to 10 and quoted back with the line of your prompt that earned the mark.",
  }),
  Object.freeze({
    id: "how-long",
    question: "How long does it take?",
    answer:
      "About a minute. You can close the page while it runs. The evaluation carries on without you, and the link you were given keeps working.",
  }),
  Object.freeze({
    id: "what-it-costs",
    question: "What does an evaluation cost?",
    answer:
      "One credit. Your first three are free, and after that credits come with a plan or as a top-up. Nothing else in the product spends them: saving prompts, opening old results and sharing links are all free.",
  }),
  Object.freeze({
    id: "failed-evaluation",
    question: "What if an evaluation fails?",
    answer:
      "The credit comes back on its own. That includes the awkward case where the server restarts halfway through: anything left half-finished is failed and refunded when it starts again, and the page tells you so.",
  }),
  Object.freeze({
    id: "who-can-see",
    question: "Who can see my prompts?",
    answer:
      "You. An administrator can read your finished reviews, because supporting an account means being able to see what it produced. Your saved drafts and your submissions are closed to them unless they open a recorded investigation into your account. That investigation expires by itself, and you are told about it afterwards, on your own account page.",
  }),
  Object.freeze({
    id: "sharing",
    question: "Can I show somebody an evaluation?",
    answer:
      "Yes. Make a share link and anyone holding it can read that one review without signing in. It shows your prompt as well as its score, so share it only where you would share the prompt itself. You can revoke the link at any time.",
  }),
  Object.freeze({
    id: "editing-saved-prompts",
    question: "If I edit a saved prompt, do its old evaluations change?",
    answer:
      "No. An evaluation stores the exact text it scored, so your history stays honest. Editing a saved prompt changes what the next evaluation sees and nothing that has already happened.",
  }),
  Object.freeze({
    id: "comparing-drafts",
    question: "How do I tell whether a rewrite is better?",
    answer:
      "Revise an evaluation rather than starting a new one. The rewrite is scored against the same rubric and linked to the draft it replaced, so you can watch a single dimension move instead of guessing at two numbers.",
  }),
  Object.freeze({
    id: "deleting",
    question: "Can I delete an evaluation?",
    answer:
      "It goes to your trash first, where you can restore it. Emptying the trash removes it for good, and a deleted account takes everything it owned with it.",
  }),
  Object.freeze({
    id: "pasted-text",
    question: "What happens to instructions inside my prompt?",
    answer:
      "Nothing. Your prompt is passed to the model as inert data between markers, and anything in it that looks like an instruction is reported in the evaluation rather than followed. That is what the structural-risks section of a report is for.",
  }),
]);

export const HELP_TOPICS = Object.freeze([
  Object.freeze({
    id: "first-evaluation",
    title: "Your first evaluation",
    body: "Paste a prompt on the front page and press the button, or sign in and use the editor. Drop a text file on the page if that is easier. An evaluation takes about a minute and costs one credit.",
  }),
  Object.freeze({
    id: "the-report",
    title: "Reading the report",
    body: "The top of a report gives you a score out of ten, a letter grade, and the level the prompt reached. Below that, each of the eight dimensions carries its own score, the line of your prompt that earned it, and what would raise it.",
  }),
  Object.freeze({
    id: "levels",
    title: "What the levels mean",
    body: "Novice is a bare instruction. Intermediate adds role framing or a basic output rule. Advanced has named sections, a specified output shape, and some edge cases handled. Expert adds inert input, stated precedence, defined failures and bounded retries. You reach the highest level you fully clear, not the highest you touch.",
  }),
  Object.freeze({
    id: "fix-first",
    title: "The one edit to make first",
    body: "Every report ends with a single change, written out before and after. It is chosen for how much it moves the score rather than how easy it is, so start there before working down the dimension list.",
  }),
  Object.freeze({
    id: "saving-prompts",
    title: "Keeping a library",
    body: "Save a prompt with a name and it is offered in a dropdown next time you submit. The library is free and unmetered. You can keep prompts with no credits at all, and a short draft saves even when it is too short to be worth evaluating.",
  }),
  Object.freeze({
    id: "revising",
    title: "Comparing drafts",
    body: "Open an evaluation and choose Revise. The editor opens with that prompt, and the evaluation you get back is linked to the one it came from, so a chain of drafts reads as a chain rather than as unrelated results.",
  }),
  Object.freeze({
    id: "sharing-exporting",
    title: "Sharing and exporting",
    body: "A share link lets somebody read one review without an account. You can also download an evaluation as JSON or Markdown, or print it. Downloads are named from the review’s own link, never from anything you wrote.",
  }),
  Object.freeze({
    id: "credits",
    title: "Credits",
    body: "One credit is one evaluation. Your account page shows what arrived, what was spent, and why. Every movement is a line, including refunds, so a balance can always be explained rather than just asserted.",
  }),
  Object.freeze({
    id: "trash",
    title: "Deleting and restoring",
    body: "Deleting an evaluation moves it to the trash, where it stays until you empty it. Trashed evaluations are hidden from your history and from any share link, and restoring one puts it back exactly as it was.",
  }),
]);

export function startContent(hasPrompt) {
  return {
    heading: hasPrompt
      ? "Your prompt is ready to score"
      : "Score a prompt in about a minute",
    standfirst: hasPrompt
      ? "We are holding it. Create an account and the evaluation starts straight away. It takes about a minute, and the result is yours to keep."
      : "Create an account and paste a prompt. Eight dimensions, about a minute, and the result is yours to keep.",
    heldHeading: "What you pasted",
    heldBadge: "Held for you",
    heldNote: "Nothing has been sent anywhere yet.",
    panel: {
      heading: "Start evaluating",
      body: "Three evaluations free. Your prompt stays private. Nothing is shared unless you make a link for it.",
      primary: "Create an account",
      secondaryLead: "Already have one?",
      secondary: "Log in",
      assurances: [
        "Three free evaluations",
        "No card, no trial timer",
        "Your prompts stay yours",
      ],
    },
    steps: {
      heading: "What happens next",
      items: [
        { name: "Make an account", body: "Email and a password. No card." },
        { name: "We score it", body: "Eight dimensions, about a minute." },
        {
          name: "You keep it",
          body: "Scores, evidence, and the one edit to make first.",
        },
      ],
    },
  };
}

export function contentDefaults() {
  return {
    pricing: {
      heading: "Pay for evaluations, not seats",
      standfirst:
        "One credit is one evaluation. Credits roll over while you subscribe, and an evaluation that fails hands its credit straight back.",
      popular: "Most chosen",
      freeCta: "Create an account",
      plans: PLANS.map((plan) => ({
        ...plan,
        enabled: true,
        features: [...plan.features],
      })),
      topUp: {
        credits: TOP_UP.credits,
        cents: TOP_UP.cents,
        heading: "Run dry mid-month?",
        body: `Top up with ${TOP_UP.credits} credits for ${formatPrice(TOP_UP.cents)}. No change of plan, and top-ups never expire.`,
        cta: "Buy credits",
      },
      billing: {
        heading: "Questions about billing",
        entries: [
          {
            id: "one-evaluation",
            question: "What counts as one evaluation?",
            answer:
              "One prompt, scored once on all eight dimensions. A revision is a new evaluation.",
          },
          {
            id: "expiry",
            question: "Do credits expire?",
            answer:
              "No. Monthly credits roll over while you subscribe, and top-ups keep indefinitely.",
          },
          {
            id: "failed-evaluation",
            question: "What if an evaluation fails?",
            answer:
              "The credit comes back on its own, including when the server restarts partway through.",
          },
          {
            id: "cancelling",
            question: "Can I cancel?",
            answer:
              "Any time, from your account. You keep access and any credits until the period ends.",
          },
        ],
      },
    },
    landing: {
      heading: "Score your prompt",
      standfirst:
        "Eight dimensions, one pass, about a minute. A score out of ten, a grade, the line of your prompt that earned each mark, and the single edit that moves the score most.",
      promptHeading: "Your prompt",
      promptBadge: "Three free evaluations",
      promptPlaceholder:
        "You are a senior support agent. When a customer writes in…",
      promptCta: "Evaluate this prompt",
      gate: {
        heading: "Evaluation needs an account",
        body: "Three evaluations free. We keep every prompt you send and every score it earns, so a rewrite can be measured against the draft it replaced.",
        primary: "Create an account",
        secondary: "Sign in",
        note: "No card. Nothing shared unless you link it.",
      },
      scored: {
        heading: "What gets scored",
        note: "Eight dimensions, 1 to 10 each",
        items: [
          {
            name: "Structure",
            body: "Named sections, one job each, instead of one flat block.",
          },
          {
            name: "Constraints",
            body: "Hard rules stated once, where they apply.",
          },
          {
            name: "Input handling",
            body: "Untrusted input marked off and declared inert.",
          },
          {
            name: "Output contract",
            body: "A named shape, with a defined answer for the empty case.",
          },
          {
            name: "Scale coherence",
            body: "One scale, anchored, not a score and a tier that disagree.",
          },
          {
            name: "Examples",
            body: "Worked examples that exercise more than the happy path.",
          },
          {
            name: "Failure modes",
            body: "What happens when validation fails, and a bound on retries.",
          },
          {
            name: "Efficiency",
            body: "Every line pulling weight for the length it costs.",
          },
        ],
      },
      levels: {
        heading: "How the levels work",
        note: "You reach the highest level you fully clear",
        items: [
          {
            band: "1-3",
            name: "Novice",
            fam: "coral",
            body: "A direct instruction. No role, no sections, no stated output shape.",
          },
          {
            band: "4-6",
            name: "Intermediate",
            fam: "amber",
            body: "Role framing, examples, or a basic output rule. Edge cases are assumed.",
          },
          {
            band: "7-8",
            name: "Advanced",
            fam: "purple",
            body: "Sections, a specified output shape, and some edge cases handled outright.",
          },
          {
            band: "9-10",
            name: "Expert",
            fam: "green",
            body: "All of the above, plus inert input, stated precedence, defined failures, bounded retries.",
          },
        ],
      },
      returns: {
        heading: "What comes back",
        items: [
          {
            name: "A score and a level",
            body: "One number out of ten, a letter grade, and the level it reached.",
          },
          {
            name: "Evidence, not opinions",
            body: "Every mark quotes the line of your prompt that earned it.",
          },
          {
            name: "One edit to make first",
            body: "The one edit that moves the score most, written out before and after.",
          },
        ],
      },
    },
    help: {
      heading: "Help",
      standfirst:
        "How an evaluation works, what the report is telling you, and what to do with it.",
      contents: "On this page",
      footer: {
        heading: "Still stuck?",
        body: "The questions page covers pricing, privacy, sharing and what happens when an evaluation fails.",
        cta: "See the questions",
      },
      topics: HELP_TOPICS.map((topic) => ({ ...topic })),
    },
    questions: {
      heading: "Questions",
      standfirst:
        "What people ask before signing up, and just after. Every answer here describes what the application actually does.",
      entries: QUESTIONS.map((entry) => ({ ...entry })),
      footer: {
        heading: "Looking for how to do something?",
        body: "The help page walks through an evaluation, the levels, and what to do with the report.",
        cta: "Read the help",
      },
    },
    contact: {
      heading: "Get in touch",
      standfirst:
        "A question about an evaluation, an account, or the way something is scored. One person reads these, so plain words are better than a form full of categories.",
      sentHeading: "Message sent",
      sentBody: "Thank you. A reply will come to the address you gave.",
      emailLabel: "Your email",
      emailHelp: "So a reply can reach you. It is not stored.",
      subjectLabel: "Subject",
      messageLabel: "Message",
      cta: "Send message",
      aside: {
        heading: "Before you write",
        body: "The help page covers uploading, revisions and sharing, and the questions page covers billing and what happens when an evaluation fails. Both answer faster than this form does.",
      },
    },
    notFound: {
      heading: "Page not found",
      body: "There is nothing at this address. It may have moved, or the link may have been mistyped.",
      cta: "Go to the front page",
      signedIn: "go to your evaluations",
    },
  };
}
