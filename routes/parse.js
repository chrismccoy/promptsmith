import {
  likePattern,
  FILTERABLE_GRADES,
  FILTERABLE_TIERS,
} from "../domain/search.js";
import { tooLong } from "../domain/limits.js";

export const MAX_LIST_LIMIT = 50;

export const DEFAULT_LIST_LIMIT = 20;

export function validatePromptBody(body, limits) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const { prompt } = body;
  if (typeof prompt !== "string") {
    return {
      ok: false,
      error: 'Field "prompt" is required and must be a string.',
    };
  }
  const trimmed = prompt.trim();
  if (trimmed.length < limits.minPromptChars) {
    return { ok: false, error: "Please paste a prompt before analyzing." };
  }
  const long = tooLong(trimmed, limits.maxPromptChars);
  if (long) return { ok: false, error: long };

  return { ok: true, value: trimmed };
}

export function publicOrigin(req, config) {
  if (config?.publicUrl) return config.publicUrl;

  const header = req.get?.("host") ?? null;
  const forwarded = Boolean(
    req.host && header && req.host !== header.split(":")[0],
  );
  const host = forwarded ? req.host : (header ?? req.host);
  return `${req.protocol}://${host}`;
}

export function parseId(value) {
  if (!/^\d+$/.test(String(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function parseSlug(value) {
  const text = String(value ?? "");
  return /^[A-Za-z0-9_-]{8,64}$/.test(text) ? text : null;
}

export function parsePage(value) {
  if (!/^\d+$/.test(String(value))) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function parseLimit(
  value,
  { fallback = DEFAULT_LIST_LIMIT, max = MAX_LIST_LIMIT } = {},
) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(String(value))) return null;
  const limit = Number(value);
  if (limit < 1) return null;
  return Math.min(limit, max);
}

export function parseCriteria(query) {
  const q = String(query?.q ?? "").trim();
  const grade = String(query?.grade ?? "").toUpperCase();
  const tier = String(query?.tier ?? "");

  return {
    q,
    search: likePattern(q),
    grade: FILTERABLE_GRADES.includes(grade) ? grade : null,
    tier:
      FILTERABLE_TIERS.find(
        (known) => known.toLowerCase() === tier.toLowerCase(),
      ) ?? null,
  };
}

export function criteriaPath(base, criteria, page = 1) {
  const parts = [];
  if (criteria?.q) parts.push("search", encodeURIComponent(criteria.q));
  if (criteria?.grade) parts.push("grade", criteria.grade);
  if (criteria?.tier) parts.push("level", criteria.tier.toLowerCase());
  if (page > 1) parts.push("page", String(page));
  return parts.length > 0 ? `${base}/${parts.join("/")}` : base;
}

export function pathCriteria(segments) {
  if (segments.length % 2 !== 0) return null;

  const query = {};
  for (let at = 0; at < segments.length; at += 2) {
    const key = { search: "q", grade: "grade", level: "tier", page: "page" }[
      segments[at]
    ];
    if (!key || key in query) return null;
    query[key] = segments[at + 1];
  }
  return query;
}
