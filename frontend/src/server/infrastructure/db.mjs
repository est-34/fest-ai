import pg from "pg";
import { bad_request } from "../shared/domain/errors.mjs";
import { settings } from "./config.mjs";

// 커서 비교에 필요한 PostgreSQL의 마이크로초를 보존한다.
function parser(oid, format) {
  if (oid === 1184)
    return (value) => Object.assign(new Date(value), { timestamp: value });
  if (oid === 20 || oid === 1700) return Number;
  return pg.types.getTypeParser(oid, format);
}

export function createPool(options = {}) {
  return new pg.Pool({
    connectionString: settings.database_url,
    types: { getTypeParser: parser },
    connectionTimeoutMillis: 5000,
    ...options,
  });
}

globalThis.festPool ??= createPool({ application_name: "festai-api" });
export const pool = globalThis.festPool;

// 기존 SQL 문장의 위치·이름 매개변수를 pg 바인딩으로 변환한다.
function bind(sql, params) {
  const values = [];
  const text = sql.replace(/%%|%(?:\((\w+)\))?s/g, (token, key) => {
    if (token === "%%") return "%";
    const index = key ?? values.length;
    if (!Object.hasOwn(params, index)) throw new Error("Missing SQL parameter");
    values.push(params[index]);
    return `$${values.length}`;
  });
  return { text, values };
}

export class DatabaseSession {
  #pool;
  #client;
  #savepoints = 0;

  constructor(targetPool = pool) {
    this.#pool = targetPool;
  }

  async execute(sql, params = []) {
    if (!this.#client) {
      this.#client = await this.#pool.connect();
      await this.#client.query("BEGIN");
    }
    return this.#client.query(bind(sql, params));
  }

  async savepoint(work) {
    const name = `sp_${++this.#savepoints}`;
    await this.execute(`SAVEPOINT ${name}`);
    try {
      const result = await work();
      await this.execute(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      await this.execute(`ROLLBACK TO SAVEPOINT ${name}`);
      await this.execute(`RELEASE SAVEPOINT ${name}`);
      throw error;
    }
  }

  async commit() {
    await this.close("COMMIT");
  }

  async close(command = "ROLLBACK") {
    const client = this.#client;
    if (!client) return;
    this.#client = undefined;
    try {
      await client.query(command);
    } catch (error) {
      client.release(error);
      throw error;
    }
    client.release();
  }
}

/** @param {any} [params] */
export const one = async (connection, sql, params = []) =>
  (await connection.execute(sql, params)).rows[0] ?? null;

/** @param {any} [params] */
export const all_rows = async (connection, sql, params = []) =>
  (await connection.execute(sql, params)).rows;

export const jsonb = JSON.stringify;

/** @returns {[string, unknown[]]} */
export function set_clause(values) {
  const keys = Object.keys(values);
  if (!keys.length || !keys.every((key) => /^[a-z_]+$/.test(key)))
    throw bad_request("VALIDATION_ERROR", "변경할 값을 확인해 주세요.");
  return [
    keys.map((key) => `${key}=%s`).join(","),
    Object.values(values).map((value) =>
      value !== null && typeof value === "object" ? jsonb(value) : value,
    ),
  ];
}

export function safety_facility_order(column = "facility_type") {
  return `CASE WHEN ${column} ILIKE ANY(ARRAY['%MEDICAL%','%SAFETY%','%FIRST_AID%','%FIRSTAID%','%AED%','%EMERGENCY%','%SECURITY%']) THEN 0 ELSE 1 END`;
}

export function keyset(column = "created_at", alias = "") {
  const prefix = alias ? `${alias}.` : "";
  return `(%(after_at)s::timestamptz IS NULL OR (${prefix}${column},${prefix}id) < (%(after_at)s::timestamptz,%(after_id)s::uuid))`;
}
