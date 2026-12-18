import { guard } from "./guard.js";
import { newHoldToken } from "../lib/tokens.js";
import { HOLD_MINUTES } from "../domain/policy.js";

const INSERT_HELD = `
  INSERT INTO held_prompts (token, prompt, expires_at)
  VALUES (?, ?, datetime('now', ?))
`;

const CLAIM_HELD = `
  DELETE FROM held_prompts
   WHERE token = ? AND expires_at > datetime('now')
  RETURNING prompt
`;

const PEEK_HELD = `
  SELECT prompt FROM held_prompts
   WHERE token = ? AND expires_at > datetime('now')
`;

const SWEEP_HELD =
  "DELETE FROM held_prompts WHERE expires_at <= datetime('now')";

export function createHeldPromptsRepository(db) {
  const insertHeld = db.prepare(INSERT_HELD);
  const claimHeld = db.prepare(CLAIM_HELD);
  const peekHeld = db.prepare(PEEK_HELD);
  const sweepHeld = db.prepare(SWEEP_HELD);

  const hold = guard("hold a prompt", (prompt) => {
    const token = newHoldToken();
    insertHeld.run(token, prompt, `+${HOLD_MINUTES} minutes`);
    return token;
  });

  const claim = guard(
    "claim a held prompt",
    (token) => claimHeld.get(String(token ?? ""))?.prompt ?? null,
  );

  const peek = guard(
    "read a held prompt",
    (token) => peekHeld.get(String(token ?? ""))?.prompt ?? null,
  );

  const sweep = guard("sweep held prompts", () => sweepHeld.run().changes);

  return { hold, claim, peek, sweep };
}
