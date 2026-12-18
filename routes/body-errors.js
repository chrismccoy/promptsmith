export function bodyErrors() {
  return (err, _req, res, next) => {
    if (err?.type === "entity.too.large") {
      return res
        .status(400)
        .json({ error: "That prompt is too large to analyze." });
    }
    if (err instanceof SyntaxError && "body" in err) {
      return res
        .status(400)
        .json({ error: "Request body must be valid JSON." });
    }
    return next(err);
  };
}
