import authRoutes from "./adapters/http/auth.mjs";
import * as schemas from "./schemas.mjs";

export const routes = [...authRoutes];
export { schemas };
