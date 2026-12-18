import { guard } from "./guard.js";

const INSERT_EVENT =
  "INSERT OR IGNORE INTO webhook_events (stripe_event_id, type) VALUES (?, ?)";

export function createWebhookEventsRepository(db) {
  const insert = db.prepare(INSERT_EVENT);

  const remember = guard("remember a webhook event", (eventId, type) => {
    return insert.run(eventId, type).changes === 1;
  });

  return { remember };
}
