import { contentDefaults } from "../domain/content/index.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const SESSION_COOKIE = "sid";

export function sessionCookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: config.session.cookieSecure,
    maxAge: config.session.days * MS_PER_DAY,
    path: "/",
  };
}

export function readCookie(header, name) {
  if (typeof header !== "string" || !header) return null;

  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function sessionMiddleware(auth) {
  return (req, res, next) => {
    const token = readCookie(req.headers?.cookie, SESSION_COOKIE);
    const loaded = token ? auth.loadSession(token) : null;
    req.user = loaded?.user ?? null;
    req.sessionToken = loaded ? token : null;
    res.locals.signedIn = Boolean(req.user);
    next();
  };
}

function refuseAnonymous(req, res, api) {
  if (api) return res.status(401).json({ error: "Sign in to continue." });
  return res.redirect(
    `/login?next=${encodeURIComponent(req.originalUrl ?? "/")}`,
  );
}

export function seeOther(res, path) {
  return res.redirect(303, path);
}

export function notFound(res, { api = false, message = "Not found." } = {}) {
  if (api) return res.status(404).json({ error: message });
  res.locals.notFound ??= contentDefaults().notFound;
  return res.status(404).render("pages/404");
}

export function notFoundLocals({ content }) {
  return (_req, res, next) => {
    res.locals.notFound = content.read("notFound");
    next();
  };
}

export function confirmed(req) {
  return req.body?.confirm === "yes";
}

export function requireUser({ api = false } = {}) {
  return (req, res, next) => {
    if (!req.user) return refuseAnonymous(req, res, api);
    return next();
  };
}

export function requireAdmin({ api = false } = {}) {
  return (req, res, next) => {
    if (!req.user) return refuseAnonymous(req, res, api);
    if (req.user.role !== "admin") return notFound(res, { api });
    return next();
  };
}
