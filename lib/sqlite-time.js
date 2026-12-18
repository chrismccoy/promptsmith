export function toSqliteDatetime(at) {
  return at.toISOString().replace("T", " ").slice(0, 19);
}
