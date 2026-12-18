export const CONSOLE_LOGGER = Object.freeze({
  warn: (...args) => console.warn(...args),
  error: (...args) => console.error(...args),
  log: (...args) => console.log(...args),
});

export function createMemoryLogger() {
  const lines = [];

  const record =
    (level) =>
    (...args) =>
      lines.push({ level, message: args.join(" ") });
  return {
    warn: record("warn"),
    error: record("error"),
    log: record("log"),
    lines,
  };
}
