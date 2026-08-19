const devSecret = "development-only-secret-change-me-now";

export const settings = {
  get database_url() {
    return (
      process.env.DATABASE_URL ??
      "postgres://festival:festival@localhost:5432/festival"
    );
  },
  get jwt_secret() {
    const env = process.env;
    const secret = env.JWT_SECRET || devSecret;
    const dev =
      env.NODE_ENV !== "production" &&
      (env.ENVIRONMENT ?? env.NODE_ENV) === "development";
    if (
      !dev &&
      (secret.trim().length < 32 ||
        [devSecret, "replace-with-at-least-32-random-characters"].includes(
          secret.trim(),
        ))
    )
      throw new Error("JWT_SECRET 설정을 확인해 주세요.");
    return secret;
  },
  get access_token_minutes() {
    return Number(process.env.ACCESS_TOKEN_MINUTES ?? 15);
  },
  get refresh_token_days() {
    return Number(process.env.REFRESH_TOKEN_DAYS ?? 7);
  },
  get visitor_session_hours() {
    return Number(process.env.VISITOR_SESSION_HOURS ?? 24);
  },
  get login_max_failures() {
    return Number(process.env.LOGIN_MAX_FAILURES ?? 5);
  },
  get login_lock_minutes() {
    return Number(process.env.LOGIN_LOCK_MINUTES ?? 5);
  },
  get recommendation_event_retention_days() {
    return Number(process.env.RECOMMENDATION_EVENT_RETENTION_DAYS ?? 180);
  },
  get idempotency_retention_days() {
    return Number(process.env.IDEMPOTENCY_RETENTION_DAYS ?? 7);
  },
  get visitor_session_retention_days() {
    return Number(process.env.VISITOR_SESSION_RETENTION_DAYS ?? 180);
  },
};
