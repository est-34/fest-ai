import { jsonb, one } from "../../../infrastructure/db.mjs";

export class PostgresIdempotencyRepository {
  constructor(session) {
    this.session = session;
  }

  lock(scope, key) {
    return this.session.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", [
      `${scope}:${key}`,
    ]);
  }

  previous(scope, key) {
    return one(
      this.session,
      "SELECT * FROM idempotency_records WHERE scope=%s AND key=%s",
      [scope, key],
    );
  }

  save(scope, key, request_hash, response_status, response_body) {
    return this.session.execute(
      "INSERT INTO idempotency_records(scope,key,request_hash,response_status,response_body) VALUES(%s,%s,%s,%s,%s)",
      [scope, key, request_hash, response_status, jsonb(response_body)],
    );
  }
}
