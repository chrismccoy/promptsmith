import { randomBytes } from "node:crypto";

const TOKEN_BYTES = 32;

const PUBLIC_ID_BYTES = 9;

function newToken() {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function newSessionToken() {
  return newToken();
}

export function newShareToken() {
  return newToken();
}

export function newPasswordToken() {
  return newToken();
}

export function newHoldToken() {
  return newToken();
}

export function newPublicId() {
  return randomBytes(PUBLIC_ID_BYTES).toString("base64url");
}
