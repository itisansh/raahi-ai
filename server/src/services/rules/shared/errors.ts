/** Base class for domain rule violations. Mapped to HTTP 400 at the edge. */
export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export class NotFoundError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "NotFoundError";
  }
}

/** Thrown when an authenticated route is reached without a valid session user. Mapped to HTTP 401. */
export class UnauthorizedError extends Error {
  constructor(
    public code = "unauthenticated",
    message = "Sign in required",
  ) {
    super(message);
    this.name = "UnauthorizedError";
  }
}
