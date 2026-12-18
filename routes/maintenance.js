const RETRY_AFTER = 600;

const ALWAYS_OPEN = Object.freeze([
  "/api/health",
  "/login",
  "/logout",
  "/css/",
  "/fonts/",
  "/vendor/",
  "/screenshots",
  "/screenshots/",
]);

function alwaysOpen(pathname) {
  return ALWAYS_OPEN.some((open) =>
    open.endsWith("/") ? pathname.startsWith(open) : pathname === open,
  );
}

export function maintenanceMiddleware({ settings }) {
  return (req, res, next) => {
    const current = settings.all();
    const on = current.maintenance_mode === true;

    res.locals.maintenance = on;

    if (!on) return next();
    if (req.user?.role === "admin") return next();
    if (alwaysOpen(req.path)) return next();

    res.setHeader("Retry-After", String(RETRY_AFTER));

    if (req.path.startsWith("/api/")) {
      return res.status(503).json({ error: current.maintenance_message });
    }

    return res.status(503).render("pages/maintenance", {
      user: req.user ?? null,
      active: "review",
      indexable: false,
      message: current.maintenance_message,
    });
  };
}
