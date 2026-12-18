function fence(text) {
  const body = String(text ?? "");
  const runs = [...body.matchAll(/^ {0,3}(`{3,})/gm)].map(
    (match) => match[1].length,
  );
  const longest = Math.max(0, ...runs);
  const marker = "`".repeat(Math.max(3, longest + 1));
  return `${marker}\n${body}\n${marker}`;
}

function listOr(items, render) {
  if (!items?.length) return "_None recorded._";
  return items.map((item) => `- ${render(item)}`).join("\n");
}

export function toMarkdown(evaluation) {
  const {
    overall,
    dimensions,
    strengths,
    risks,
    top_improvement: fix,
  } = evaluation;

  const sections = [
    `# Prompt review - ${overall.score}/10 (${overall.grade}, ${overall.tier})`,
    overall.summary,
    `_Reviewed ${evaluation.created_at}._`,

    "## Dimension scores",
    dimensions
      .map((d) => `- **${d.name}** - ${d.score}/10 (${d.level})`)
      .join("\n"),

    "## What holds up",
    listOr(strengths, (item) => `**${item.label}** - ${item.why}`),

    "## What breaks",
    listOr(risks, (item) => `**${item.label}** - ${item.risk}`),

    "## The edit to make first",
    fix
      ? `**${fix.label}** - ${fix.edit}\n\nBefore:\n${fence(fix.before)}\n\nAfter:\n${fence(fix.after)}`
      : "_None recorded._",

    "## The prompt",
    fence(evaluation.prompt),
  ];

  return `${sections.join("\n\n")}\n`;
}
