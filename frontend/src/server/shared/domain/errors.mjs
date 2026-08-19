export class AppError extends Error {
  constructor(status, code, message, details = [], retryable = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryable = retryable;
  }
}

export const bad_request = (code, message) => new AppError(400, code, message);
export const unauthorized = (
  code = "UNAUTHENTICATED",
  message = "인증이 필요합니다.",
) => new AppError(401, code, message);
export const forbidden = (
  code = "FORBIDDEN",
  message = "접근 권한이 없습니다.",
) => new AppError(403, code, message);
export const conflict = (code, message) => new AppError(409, code, message);
export const unprocessable = (code, message) =>
  new AppError(422, code, message);

export function found(row, message = "리소스를 찾을 수 없습니다.") {
  if (!row || (Array.isArray(row) && !row.length))
    throw new AppError(404, "RESOURCE_NOT_FOUND", message);
  return row;
}

export const isUniqueViolation = (error) => error?.code === "23505";
