export function embedJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
