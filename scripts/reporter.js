export default async function* minimal(source) {
  let pass = 0;
  let fail = 0;
  let skip = 0;
  const failures = [];

  for await (const event of source) {
    if (event.type !== "test:pass" && event.type !== "test:fail") continue;
    const data = event.data ?? {};
    if (data.details?.type === "suite") continue;

    if (data.skip || data.todo) skip++;
    else if (event.type === "test:pass") pass++;
    else {
      fail++;
      const cause = data.details?.error?.cause ?? data.details?.error;
      failures.push(`FAIL ${data.name}: ${cause?.message ?? "failed"}`);
    }
  }

  const count = pass + fail + skip;
  yield `count: ${count} pass: ${pass} fail: ${fail} skip: ${skip}\n`;
  for (const line of failures) yield `${line}\n`;
}
