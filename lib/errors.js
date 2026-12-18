export const GENERIC_MESSAGE =
  "Something went wrong while analyzing your prompt. Please try again.";

export class AppError extends Error {
  constructor(
    message,
    { cause, publicStatus = 500, publicMessage = GENERIC_MESSAGE } = {},
  ) {
    super(message);
    this.name = new.target.name;
    if (cause !== undefined) {
      this.cause = cause;
    }
    this.publicStatus = publicStatus;
    this.publicMessage = publicMessage;
  }
}

export class SchemaValidationError extends AppError {
  constructor(message, options = {}) {
    super(message, {
      ...options,
      publicStatus: 502,
      publicMessage:
        "The analysis came back in an unexpected format. Please try again.",
    });
  }
}

export class NotConfiguredError extends AppError {
  constructor(message, options = {}) {
    super(message, {
      ...options,
      publicStatus: 503,
      publicMessage:
        "Prompt analysis is not configured on this server yet. Please try again later.",
    });
  }
}

export class ProviderError extends AppError {
  constructor(message, { status, cause } = {}) {
    const rateLimited = status === 429;
    super(message, {
      cause,
      publicStatus: rateLimited ? 429 : 502,
      publicMessage: rateLimited
        ? "The analysis service is busy right now. Please try again in a moment."
        : "The analysis service is unavailable right now. Please try again shortly.",
    });
    this.status = status;
  }
}

export class DatabaseError extends AppError {
  constructor(message, options = {}) {
    super(message, {
      ...options,
      publicStatus: 500,
      publicMessage: "Could not save your analysis. Please try again.",
    });
  }
}

export class ContractError extends AppError {
  constructor(message) {
    super(message, {
      publicStatus: 500,
      publicMessage: "Something went wrong. Please try again.",
    });
  }
}

export class InvalidCredentialsError extends AppError {
  constructor(message, options = {}) {
    super(message, {
      ...options,
      publicStatus: 401,
      publicMessage: "That email and password do not match an account.",
    });
  }
}

export function toPublicError(error) {
  return {
    status: error?.publicStatus ?? 500,
    message: error?.publicMessage ?? GENERIC_MESSAGE,
  };
}

export function isUniqueViolation(error) {
  const codes = [error?.code, error?.cause?.code];
  return codes.some(
    (code) =>
      code === "SQLITE_CONSTRAINT_UNIQUE" ||
      code === "SQLITE_CONSTRAINT_PRIMARYKEY",
  );
}
