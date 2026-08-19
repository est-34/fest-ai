import privacyRoutes from "./adapters/http/privacy.mjs";
import {
  delete_ai_logs,
  purge_personal_data,
  purge_sessions,
  record_identity,
} from "./application/privacy.mjs";
import { CONSENT_ITEMS, RETENTION_POLICY, WITHDRAWABLE } from "./domain.mjs";
import * as schemas from "./schemas.mjs";

export const routes = [...privacyRoutes];
export {
  CONSENT_ITEMS,
  delete_ai_logs,
  purge_personal_data,
  purge_sessions,
  RETENTION_POLICY,
  record_identity,
  schemas,
  WITHDRAWABLE,
};
