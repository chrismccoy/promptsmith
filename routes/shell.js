import { NAV_GROUPS, visibleLinks } from "../config/navigation.js";

export function shellLocals({
  credits,
  repository,
  prompts,
  refunds,
  checkout = null,
}) {
  const features = Object.freeze({ payments: Boolean(checkout) });

  return (req, res, next) => {
    let counts = null;
    let balance = null;

    req.counts = () => {
      if (counts === null) {
        const owner = { userId: req.user.id };
        counts = {
          history: repository.countEvaluations(owner),
          trash: repository.countTrashed(owner),
          prompts: prompts.countForUser(req.user.id),
          ...(req.user.role === "admin"
            ? { refunds: refunds.countPending() }
            : {}),
        };
      }
      return counts;
    };

    req.balance = () => {
      if (balance === null) balance = credits.balance(req.user.id);
      return balance;
    };

    req.shell = (extra = {}) => ({
      user: req.user,
      credits: req.balance(),
      counts: req.counts(),
      navGroups: NAV_GROUPS,
      visibleLinks: (user, counts) => visibleLinks(user, counts, features),
      hasBilling: features.payments,
      ...extra,
    });

    next();
  };
}
