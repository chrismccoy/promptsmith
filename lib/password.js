import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

const SALT_BYTES = 16;
const KEY_BYTES = 64;

const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 };

export async function hashPassword(plain) {
  const salt = randomBytes(SALT_BYTES);
  const key = await scryptAsync(plain, salt, KEY_BYTES, SCRYPT_OPTIONS);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function verifyPassword(plain, stored) {
  if (typeof stored !== "string") return false;

  const [saltHex, keyHex] = stored.split(":");
  if (
    !saltHex ||
    !keyHex ||
    !/^[0-9a-f]+$/.test(saltHex) ||
    !/^[0-9a-f]+$/.test(keyHex)
  ) {
    return false;
  }

  const key = Buffer.from(keyHex, "hex");
  if (key.length !== KEY_BYTES) return false;

  const candidate = await scryptAsync(
    plain,
    Buffer.from(saltHex, "hex"),
    KEY_BYTES,
    SCRYPT_OPTIONS,
  );
  return timingSafeEqual(key, candidate);
}
