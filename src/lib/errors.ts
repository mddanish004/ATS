export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "EMAIL_NOT_VERIFIED"
  | "FORBIDDEN"
  | "ORGANIZATION_REQUIRED"
  | "RESOURCE_NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "APPROVAL_REQUIRED"
  | "APPROVAL_EXPIRED"
  | "APPROVAL_ALREADY_DECIDED"
  | "PAYLOAD_HASH_MISMATCH"
  | "INTEGRATION_NOT_CONFIGURED"
  | "UPSTREAM_UNAVAILABLE"
  | "INTERNAL_ERROR";

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  EMAIL_NOT_VERIFIED: 403,
  FORBIDDEN: 403,
  ORGANIZATION_REQUIRED: 403,
  RESOURCE_NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  APPROVAL_REQUIRED: 403,
  APPROVAL_EXPIRED: 410,
  APPROVAL_ALREADY_DECIDED: 409,
  PAYLOAD_HASH_MISMATCH: 409,
  INTEGRATION_NOT_CONFIGURED: 503,
  UPSTREAM_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }
}

export const errors = {
  validation: (message = "Invalid input", details: Record<string, unknown> = {}) =>
    new AppError("VALIDATION_ERROR", message, details),
  unauthenticated: (message = "Authentication required") =>
    new AppError("UNAUTHENTICATED", message),
  emailNotVerified: (message = "Verify your email address before continuing") =>
    new AppError("EMAIL_NOT_VERIFIED", message),
  forbidden: (message = "You do not have permission to perform this action") =>
    new AppError("FORBIDDEN", message),
  organizationRequired: (message = "Select or create an organization first") =>
    new AppError("ORGANIZATION_REQUIRED", message),
  notFound: (resource = "Resource") =>
    new AppError("RESOURCE_NOT_FOUND", `${resource} not found`),
  conflict: (message: string, details: Record<string, unknown> = {}) =>
    new AppError("CONFLICT", message, details),
  rateLimited: (message = "Too many requests. Try again shortly.") =>
    new AppError("RATE_LIMITED", message),
  payloadTooLarge: (message = "File exceeds the maximum allowed size") =>
    new AppError("PAYLOAD_TOO_LARGE", message),
  unsupportedMediaType: (message = "Unsupported file type") =>
    new AppError("UNSUPPORTED_MEDIA_TYPE", message),
  approvalRequired: (message = "Human approval is required for this action") =>
    new AppError("APPROVAL_REQUIRED", message),
  approvalExpired: (message = "This approval request has expired") =>
    new AppError("APPROVAL_EXPIRED", message),
  approvalAlreadyDecided: (message = "This approval request was already decided") =>
    new AppError("APPROVAL_ALREADY_DECIDED", message),
  payloadHashMismatch: (message = "Approved payload no longer matches the request") =>
    new AppError("PAYLOAD_HASH_MISMATCH", message),
  integrationNotConfigured: (provider: string) =>
    new AppError("INTEGRATION_NOT_CONFIGURED", `${provider} is not configured`),
  upstream: (message = "An upstream service is temporarily unavailable") =>
    new AppError("UPSTREAM_UNAVAILABLE", message),
  internal: (message = "Unexpected server error") => new AppError("INTERNAL_ERROR", message),
};

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
