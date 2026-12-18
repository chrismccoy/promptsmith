let counter = 0;

export async function signedInAgent(baseUrl, context, options = {}) {
  counter += 1;
  const {
    email = `agent${counter}@example.com`,
    password = "a good password",
    role = "user",
    credits = 0,
  } = options;

  const user = await context.auth.register({ email, password, role });
  if (credits > 0) context.credits.grant(user.id, credits, "admin_grant");

  const response = await fetch(`${baseUrl}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email, password }).toString(),
  });

  const setCookie = response.headers.get("set-cookie");
  if (!setCookie)
    throw new Error(`sign-in failed for ${email} (status ${response.status})`);

  return { cookie: setCookie.split(";")[0], user };
}
