import { parseSlug } from './parse.js';

export function ownedId(slug, { resolve, ownerOf, allows }) {
  const parsed = parseSlug(slug);
  const id = parsed === null ? null : resolve(parsed);
  if (id === null) return null;

  return allows(ownerOf(id)) ? id : null;
}
