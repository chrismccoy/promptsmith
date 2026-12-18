import test from "node:test";
import assert from "node:assert/strict";
import {
  readCookie,
  requireUser,
  requireAdmin,
  sessionMiddleware,
  notFound,
  seeOther,
  notFoundLocals,
} from "../../routes/guards.js";

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    redirectedTo: null,
    locals: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    redirect(statusOrLocation, maybeLocation) {
      if (maybeLocation === undefined) {
        this.redirectedTo = statusOrLocation;
      } else {
        this.statusCode = statusOrLocation;
        this.redirectedTo = maybeLocation;
      }
      return this;
    },
    render(view, locals) {
      this.body = { view, locals };
      return this;
    },
  };
}

test("a cookie is read out of a header holding several", () => {
  assert.equal(readCookie("sid=abc123; theme=dark", "sid"), "abc123");
  assert.equal(readCookie("theme=dark; sid=abc123", "sid"), "abc123");
  assert.equal(readCookie("sid=abc123", "sid"), "abc123");
});

test("a missing cookie or header reads as null", () => {
  assert.equal(readCookie("theme=dark", "sid"), null);
  assert.equal(readCookie("", "sid"), null);
  assert.equal(readCookie(undefined, "sid"), null);
  assert.equal(
    readCookie("sidney=abc", "sid"),
    null,
    "a prefix match is not a match",
  );
});

test("a page request without a session redirects to login, keeping the path", () => {
  const res = fakeRes();
  let nextCalled = false;
  requireUser({ api: false })(
    { user: null, originalUrl: "/history" },
    res,
    () => {
      nextCalled = true;
    },
  );

  assert.equal(nextCalled, false);
  assert.equal(res.redirectedTo, "/login?next=%2Fhistory");
});

test("an API request without a session is a 401, not a redirect", () => {
  const res = fakeRes();
  requireUser({ api: true })(
    { user: null, originalUrl: "/api/evaluate" },
    res,
    () => {},
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.redirectedTo, null);
  assert.equal(typeof res.body.error, "string");
});

test("a signed-in user passes requireUser", () => {
  const res = fakeRes();
  let nextCalled = false;
  requireUser({ api: true })({ user: { id: 1, role: "user" } }, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, null);
});

test("a non-admin gets 404 from requireAdmin, never 403", () => {
  for (const api of [true, false]) {
    const res = fakeRes();
    requireAdmin({ api })({ user: { id: 1, role: "user" } }, res, () => {});
    assert.equal(
      res.statusCode,
      404,
      `api=${api}: a 403 would confirm the page exists`,
    );
  }
});

test("an admin passes requireAdmin", () => {
  const res = fakeRes();
  let nextCalled = false;
  requireAdmin({ api: false })({ user: { id: 1, role: "admin" } }, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test("a signed-out visitor hitting an admin page is sent to login, not 404", () => {
  const res = fakeRes();
  requireAdmin({ api: false })(
    { user: null, originalUrl: "/admin" },
    res,
    () => {},
  );
  assert.equal(res.redirectedTo, "/login?next=%2Fadmin");
});

test("the session middleware attaches a user when the cookie resolves", () => {
  const user = { id: 7, role: "user" };
  const auth = {
    loadSession: (token) => (token === "good" ? { user, session: {} } : null),
  };
  const req = { headers: { cookie: "sid=good" } };

  sessionMiddleware(auth)(req, fakeRes(), () => {});
  assert.equal(req.user, user);
  assert.equal(req.sessionToken, "good");
});

test("the session middleware never rejects - it leaves the decision to the guards", () => {
  const auth = { loadSession: () => null };
  for (const cookie of ["sid=stale", "theme=dark", undefined]) {
    const req = { headers: { cookie } };
    let nextCalled = false;
    sessionMiddleware(auth)(req, fakeRes(), () => {
      nextCalled = true;
    });
    assert.equal(
      nextCalled,
      true,
      `cookie "${cookie}" must still reach the next handler`,
    );
    assert.equal(req.user, null);
    assert.equal(req.sessionToken, null);
  }
});

test("the session middleware publishes whether there is a session, and nothing more", () => {
  const user = { id: 7, role: "user", email: "someone@example.com" };
  const auth = {
    loadSession: (token) => (token === "good" ? { user, session: {} } : null),
  };

  const signedIn = fakeRes();
  sessionMiddleware(auth)(
    { headers: { cookie: "sid=good" } },
    signedIn,
    () => {},
  );
  assert.equal(signedIn.locals.signedIn, true);
  assert.deepEqual(
    Object.keys(signedIn.locals),
    ["signedIn"],
    "and nothing else",
  );

  const stranger = fakeRes();
  sessionMiddleware(auth)({ headers: {} }, stranger, () => {});
  assert.equal(stranger.locals.signedIn, false);
});

test("the not-found page is handed its words when no middleware set them", () => {
  const res = fakeRes();

  notFound(res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.view, "pages/404");
  assert.ok(
    res.locals.notFound.heading,
    "the page would render without a heading",
  );
  assert.ok(res.locals.notFound.body, "and without its sentence");
  assert.ok(res.locals.notFound.cta, "and without a way out");
});

test("words the operator edited are not replaced by the shipped ones", () => {
  const res = fakeRes();
  res.locals.notFound = {
    heading: "Nothing here",
    body: "",
    cta: "Back",
    signedIn: "",
  };

  notFound(res);

  assert.equal(res.locals.notFound.heading, "Nothing here");
});

test("the API tree answers JSON and touches no page locals", () => {
  const res = fakeRes();

  notFound(res, { api: true });

  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, { error: "Not found." });
  assert.equal(
    res.locals.notFound,
    undefined,
    "a JSON refusal needs no page copy",
  );
});

test("a form that changed something answers See Other, not Found", () => {
  const res = fakeRes();

  seeOther(res, "/account/billing");

  assert.equal(res.statusCode, 303);
  assert.equal(res.redirectedTo, "/account/billing");
});

test("the not-found page is handed its words once per request, not per call site", () => {
  const res = fakeRes();
  let continued = false;

  notFoundLocals({
    content: { read: (key) => ({ key, heading: "Nothing here" }) },
  })({}, res, () => {
    continued = true;
  });

  assert.equal(
    res.locals.notFound.key,
    "notFound",
    "it reads the page it is named for",
  );
  assert.equal(res.locals.notFound.heading, "Nothing here");
  assert.ok(continued, "it decides nothing; it only supplies");
});
