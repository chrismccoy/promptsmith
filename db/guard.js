import { DatabaseError } from "../lib/errors.js";

export function guard(describe, fn, { passThrough = [] } = {}) {
  return function guarded(...args) {
    try {
      return fn.apply(this, args);
    } catch (error) {
      if (error instanceof DatabaseError) throw error;
      for (const type of passThrough) {
        if (error instanceof type) throw error;
      }
      let what;
      try {
        what = typeof describe === "function" ? describe(...args) : describe;
      } catch {
        what = "run a database operation";
      }
      throw new DatabaseError(`failed to ${what}: ${error.message}`, {
        cause: error,
      });
    }
  };
}
