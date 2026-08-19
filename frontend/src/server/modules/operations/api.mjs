import adminDocumentsRoutes from "./adapters/http/admin_documents.mjs";
import adminOpsRoutes from "./adapters/http/admin_ops.mjs";
import insightsRoutes from "./adapters/http/insights.mjs";
import { classify_issue } from "./domain.mjs";
import * as schemas from "./schemas.mjs";

export const routes = [
  ...adminOpsRoutes,
  ...adminDocumentsRoutes,
  ...insightsRoutes,
];
export { classify_issue, schemas };
