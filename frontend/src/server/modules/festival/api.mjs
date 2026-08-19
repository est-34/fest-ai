import adminContentRoutes from "./adapters/http/admin_content.mjs";
import adminCoreRoutes from "./adapters/http/admin_core.mjs";
import publicRoutes from "./adapters/http/public.mjs";
import { published_festival } from "./application/public.mjs";
import { supported_language } from "./domain.mjs";
import * as schemas from "./schemas.mjs";

export const routes = [
  ...adminCoreRoutes,
  ...adminContentRoutes,
  ...publicRoutes,
];
export { published_festival, schemas, supported_language };
