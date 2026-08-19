import businessesRoutes from "./adapters/http/businesses.mjs";
import merchantRoutes from "./adapters/http/merchant.mjs";
import * as schemas from "./schemas.mjs";

export const routes = [...businessesRoutes, ...merchantRoutes];
export { schemas };
