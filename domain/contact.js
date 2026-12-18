import { z } from "zod";

export const MAX_SUBJECT = 120;

export const MAX_MESSAGE = 4000;

export const MAX_EMAIL = 254;

function oneLine(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

const contactSchema = z.object({
  email: z
    .string()
    .min(1, "Please give an email address, so a reply can reach you.")
    .max(MAX_EMAIL, "That email address is too long.")
    .email("That does not look like an email address."),
  subject: z
    .string()
    .min(1, "Please give the message a subject.")
    .max(
      MAX_SUBJECT,
      `That subject is too long. Please keep it under ${MAX_SUBJECT} characters.`,
    ),
  message: z
    .string()
    .min(1, "Please write a message.")
    .max(
      MAX_MESSAGE,
      `That message is too long. Please keep it under ${MAX_MESSAGE} characters.`,
    ),
});

export function validateContact(body = {}) {
  const submitted = {
    email: oneLine(body?.email),
    subject: oneLine(body?.subject),
    message: String(body?.message ?? "").trim(),
  };

  const result = contactSchema.safeParse(submitted);
  if (result.success) return { ok: true, value: result.data };

  return { ok: false, error: result.error.issues[0].message };
}
