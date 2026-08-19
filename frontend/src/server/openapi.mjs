import { z } from "zod";
import { schemas as models, routes } from "./bootstrap.mjs";

const modelNames = new Map(
  Object.entries(models).map(([name, model]) => [model, name]),
);
const jsonSchema = (type) =>
  z.toJSONSchema(type, { io: "input", unrepresentable: "any" });

export function openapi() {
  const paths = {};
  const schemas = {};
  for (const route of routes) {
    /** @type {Array<{name:string, in:string, required?:boolean, schema:unknown}>} */
    const parameters = Array.from(
      route.path.matchAll(/\{(\w+)\}/g),
      ([, name]) => ({
        name,
        in: "path",
        required: true,
        schema:
          name === "kind"
            ? { type: "string", enum: ["plogging", "rentals"] }
            : { type: "string" },
      }),
    );
    if (route.query)
      for (const [name, schema] of Object.entries(
        jsonSchema(route.query).properties ?? {},
      ))
        parameters.push({ name, in: "query", schema });
    if (route.idempotency_key)
      parameters.push({
        name: "Idempotency-Key",
        in: "header",
        required: true,
        schema: { type: "string" },
      });
    if (route.if_match)
      parameters.push({
        name: "If-Match",
        in: "header",
        schema: { type: "string" },
      });
    const op = {
      parameters,
      summary: `${route.method} ${route.path}`,
      responses: {
        [route.status ?? 200]: { description: "Success" },
        default: { description: "Error" },
      },
    };
    if (route.auth || route.scoped) op.security = [{ Bearer: [] }];
    if (route.body) {
      const name = modelNames.get(route.body);
      schemas[name] ??= jsonSchema(route.body);
      op.requestBody = {
        required: true,
        content: {
          "application/json": {
            schema: { $ref: `#/components/schemas/${name}` },
          },
        },
      };
    }
    const path = `/api/v1${route.path}`;
    paths[path] ??= {};
    paths[path][route.method.toLowerCase()] = op;
  }
  for (const path of ["/health/live", "/health/ready"])
    paths[path] = { get: { responses: { 200: { description: "UP" } } } };
  return {
    openapi: "3.1.0",
    info: { title: "지역축제 DX API", version: "1.1.0" },
    paths,
    components: {
      schemas,
      securitySchemes: { Bearer: { type: "http", scheme: "bearer" } },
    },
  };
}
