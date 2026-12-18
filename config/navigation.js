export const NAV_GROUPS = Object.freeze([
  { key: "main", title: "Main" },
  { key: "library", title: "Library" },
  { key: "system", title: "System" },
]);

export const NAV_LINKS = Object.freeze([
  {
    key: "dashboard",
    label: "Dashboard",
    href: "/dashboard",
    group: "main",
    icon: "gauge",
  },
  {
    key: "submit",
    label: "Submit a prompt",
    href: "/submit",
    group: "main",
    icon: "file",
  },
  {
    key: "account",
    label: "Your account",
    href: "/account/password",
    group: "main",
    icon: "user",
  },
  {
    key: "billing",
    label: "Billing",
    href: "/account/billing",
    group: "main",
    icon: "coins",
    needs: "payments",
  },
  {
    key: "history",
    label: "History",
    href: "/history",
    group: "library",
    icon: "clock",
    count: "history",
  },
  {
    key: "prompts",
    label: "Prompts",
    href: "/prompts",
    group: "library",
    icon: "file",
    count: "prompts",
  },
  {
    key: "trash",
    label: "Trash",
    href: "/trash",
    group: "library",
    icon: "trash",
    count: "trash",
  },
  {
    key: "admin",
    label: "Site overview",
    href: "/admin",
    group: "system",
    icon: "gauge",
    admin: true,
  },
  {
    key: "people",
    label: "Users",
    href: "/admin/users",
    group: "system",
    icon: "users",
    admin: true,
  },
  {
    key: "settings",
    label: "Settings",
    href: "/admin/settings",
    group: "system",
    icon: "cog",
    admin: true,
  },
  {
    key: "content",
    label: "Page content",
    href: "/admin/content",
    group: "system",
    icon: "file",
    admin: true,
  },
  {
    key: "gift-codes",
    label: "Gift codes",
    href: "/admin/gift-codes",
    group: "system",
    icon: "coins",
    admin: true,
  },
  {
    key: "refunds",
    label: "Refunds",
    href: "/admin/refunds",
    group: "system",
    icon: "coins",
    admin: true,
    count: "refunds",
    needs: "payments",
  },
  {
    key: "investigations",
    label: "Investigations",
    href: "/admin/investigations",
    group: "system",
    icon: "users",
    admin: true,
  },
]);

export function visibleLinks(user, counts = {}, features = {}) {
  return NAV_LINKS.filter((link) => !link.admin || user?.role === "admin")
    .filter((link) => !link.needs || features[link.needs] === true)
    .map((link) => ({
      ...link,
      badge: link.count && counts[link.count] > 0 ? counts[link.count] : null,
    }));
}
