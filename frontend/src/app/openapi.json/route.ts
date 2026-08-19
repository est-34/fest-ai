import { openapi } from "@/server/openapi.mjs";
export function GET() {
  return Response.json(openapi());
}
