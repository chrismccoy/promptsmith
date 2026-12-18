const PLAN_ITEM = Object.freeze([
  { kind: "text", name: "name", label: "Name" },
  { kind: "text", name: "id", label: "Id" },
  { kind: "text", name: "blurb", label: "One line under the name" },
  { kind: "price", name: "cents", label: "Price in dollars" },
  { kind: "number", name: "credits", label: "Credits granted each period" },
  {
    kind: "select",
    name: "cadence",
    label: "Billed",
    options: ["once", "month", "year"],
    blank: "month",
  },
  { kind: "lines", name: "features", label: "Features, one per line" },
  {
    kind: "boolean",
    name: "enabled",
    label: "Show this plan on the pricing page",
  },
]);

const QUESTION_ITEM = Object.freeze([
  { kind: "text", name: "question", label: "Question" },
  { kind: "text", name: "id", label: "Id" },
  { kind: "prose", name: "answer", label: "Answer" },
]);

const TOPIC_ITEM = Object.freeze([
  { kind: "text", name: "title", label: "Title" },
  { kind: "text", name: "id", label: "Id" },
  { kind: "prose", name: "body", label: "Body" },
]);

export const CONTENT_PAGE_NAMES = Object.freeze({
  landing: "Front page",
  pricing: "Pricing",
  questions: "Questions",
  help: "Help",
  contact: "Contact",
  notFound: "Not found",
});

export const CONTENT_INTRO_LABELS = Object.freeze({
  landing: "Front page",
  pricing: "Pricing page",
  questions: "Questions page",
  help: "Help page",
  contact: "Contact page",
  notFound: "Not found page",
});

export const CONTENT_FIELDS = Object.freeze({
  landing: Object.freeze([
    { kind: "text", name: "heading", label: "Page heading" },
    { kind: "prose", name: "standfirst", label: "Opening paragraph" },
    {
      kind: "text",
      name: "promptHeading",
      label: "Heading over the prompt box",
    },
    { kind: "text", name: "promptBadge", label: "Badge beside that heading" },
    {
      kind: "text",
      name: "promptPlaceholder",
      label: "Placeholder inside the box",
    },
    { kind: "text", name: "promptCta", label: "Button under the box" },
    {
      kind: "group",
      name: "gate",
      label: "The panel on the right",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        { kind: "prose", name: "body", label: "Body" },
        { kind: "text", name: "primary", label: "First button" },
        { kind: "text", name: "secondary", label: "Second button" },
        { kind: "text", name: "note", label: "The line under the buttons" },
      ],
    },
    {
      kind: "group",
      name: "scored",
      label: "What gets scored",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        { kind: "text", name: "note", label: "The note beside it" },
        {
          kind: "list",
          name: "items",
          label: "Dimension",
          plural: "Dimensions",
          ops: "full",
          min: 1,
          max: 16,
          titleField: "name",
          item: [
            { kind: "text", name: "name", label: "Name" },
            { kind: "prose", name: "body", label: "What it means" },
          ],
        },
      ],
    },
    {
      kind: "group",
      name: "levels",
      label: "How the levels work",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        { kind: "text", name: "note", label: "The note beside it" },
        {
          kind: "list",
          name: "items",
          label: "Level",
          plural: "Levels",
          ops: "fixed",
          min: 4,
          max: 4,
          titleField: "name",
          item: [
            { kind: "text", name: "name", label: "Name" },
            { kind: "text", name: "band", label: "Band" },
            {
              kind: "select",
              name: "fam",
              label: "Colour",
              options: ["coral", "amber", "purple", "green"],
            },
            { kind: "prose", name: "body", label: "What reaches it" },
          ],
        },
      ],
    },
    {
      kind: "group",
      name: "returns",
      label: "What comes back",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        {
          kind: "list",
          name: "items",
          label: "Box",
          plural: "Boxes",
          ops: "move",
          min: 3,
          max: 3,
          titleField: "name",
          item: [
            { kind: "text", name: "name", label: "Heading" },
            { kind: "prose", name: "body", label: "Body" },
          ],
        },
      ],
    },
  ]),

  help: Object.freeze([
    { kind: "text", name: "heading", label: "Page heading" },
    { kind: "prose", name: "standfirst", label: "Opening paragraph" },
    { kind: "text", name: "contents", label: "Heading over the list of links" },
    {
      kind: "list",
      name: "topics",
      label: "Topic",
      plural: "Topics",
      ops: "full",
      min: 1,
      max: 40,
      titleField: "title",
      item: TOPIC_ITEM,
    },
    {
      kind: "group",
      name: "footer",
      label: "The block at the foot of the page",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        { kind: "prose", name: "body", label: "Body" },
        { kind: "text", name: "cta", label: "Button" },
      ],
    },
  ]),

  pricing: Object.freeze([
    { kind: "text", name: "heading", label: "Page heading" },
    { kind: "prose", name: "standfirst", label: "Opening paragraph" },
    { kind: "text", name: "popular", label: "Badge on the highlighted plan" },
    {
      kind: "text",
      name: "freeCta",
      label: "Button on a plan that costs nothing",
    },
    {
      kind: "list",
      name: "plans",
      label: "Plan",
      plural: "Plans",
      ops: "full",
      min: 1,
      max: 6,
      titleField: "name",
      item: PLAN_ITEM,
      choose: {
        field: "highlighted",
        label: "Show this plan as the one most chosen",
      },
    },
    {
      kind: "group",
      name: "topUp",
      label: "Top-up block",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        { kind: "prose", name: "body", label: "Body" },
        { kind: "text", name: "cta", label: "Button" },
        { kind: "number", name: "credits", label: "Credits" },
        { kind: "price", name: "cents", label: "Price in dollars" },
      ],
    },
    {
      kind: "group",
      name: "billing",
      label: "Billing questions",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        {
          kind: "list",
          name: "entries",
          label: "Question",
          plural: "Questions",
          ops: "full",
          min: 1,
          max: 12,
          titleField: "question",
          item: QUESTION_ITEM,
        },
      ],
    },
  ]),

  questions: Object.freeze([
    { kind: "text", name: "heading", label: "Page heading" },
    { kind: "prose", name: "standfirst", label: "Opening paragraph" },
    {
      kind: "list",
      name: "entries",
      label: "Question",
      plural: "Questions",
      ops: "full",
      min: 1,
      max: 40,
      titleField: "question",
      item: QUESTION_ITEM,
    },
    {
      kind: "group",
      name: "footer",
      label: "The block at the foot of the page",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        { kind: "prose", name: "body", label: "Body" },
        { kind: "text", name: "cta", label: "Button" },
      ],
    },
  ]),

  contact: Object.freeze([
    { kind: "text", name: "heading", label: "Page heading" },
    { kind: "prose", name: "standfirst", label: "Opening paragraph" },
    { kind: "text", name: "emailLabel", label: "Label on the address field" },
    {
      kind: "text",
      name: "emailHelp",
      label: "The line under the address field",
    },
    { kind: "text", name: "subjectLabel", label: "Label on the subject field" },
    { kind: "text", name: "messageLabel", label: "Label on the message field" },
    { kind: "text", name: "cta", label: "Button that sends the message" },
    {
      kind: "text",
      name: "sentHeading",
      label: "Heading after a message is sent",
    },
    {
      kind: "prose",
      name: "sentBody",
      label: "What it says after a message is sent",
    },
    {
      kind: "group",
      name: "aside",
      label: "The panel beside the form",
      fields: [
        { kind: "text", name: "heading", label: "Heading" },
        { kind: "prose", name: "body", label: "Body" },
      ],
    },
  ]),

  notFound: Object.freeze([
    { kind: "text", name: "heading", label: "Heading" },
    { kind: "prose", name: "body", label: "What it says under the heading" },
    { kind: "text", name: "cta", label: "Button back to the front page" },
    {
      kind: "text",
      name: "signedIn",
      label: "The second way out, shown only to somebody signed in",
    },
  ]),
});

export function fieldNames(fields) {
  return fields.map((field) => field.name);
}

export function listField(key, path) {
  let fields = CONTENT_FIELDS[key];
  if (!fields) return undefined;

  let found;
  for (const step of String(path ?? "").split(".")) {
    found = fields?.find((field) => field.name === step);
    if (!found) return undefined;
    fields = found.fields ?? found.item;
  }
  return found?.kind === "list" ? found : undefined;
}

export function documentCounts(key, document) {
  const counts = [];

  function walk(fields, node) {
    for (const field of fields ?? []) {
      const value = node?.[field.name];
      if (field.kind === "group") walk(field.fields, value ?? {});
      else if (field.kind === "list") {
        const rows = Array.isArray(value) ? value.length : 0;
        counts.push({
          label: rows === 1 ? field.label : field.plural,
          count: rows,
        });
      }
    }
  }

  walk(CONTENT_FIELDS[key], document);
  return counts;
}
