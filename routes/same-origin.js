const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function sameOriginWrites({ config }) {
  const configuredHost = config.publicUrl
    ? new URL(config.publicUrl).host
    : null;

  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();

    const site = req.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none")
      return refuse(req, res);

    const origin = req.get("origin");
    if (origin !== undefined) {
      const allowed = configuredHost ?? req.get("host");
      if (hostOf(origin) !== allowed) return refuse(req, res);
    }

    return next();
  };
}

function hostOf(origin) {
  try {
    return new URL(origin).host || null;
  } catch {
    return null;
  }
}

function refuse(req, res) {
  const message = "Cross-site request refused.";
  if (req.path.startsWith("/api/"))
    return res.status(403).json({ error: message });
  return res.status(403).type("text/plain").send(message);
}
