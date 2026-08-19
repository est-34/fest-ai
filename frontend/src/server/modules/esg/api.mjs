import adminEsgRoutes from "./adapters/http/admin_esg.mjs";
import {
  fail_job,
  JOB_HANDLERS,
  MAX_ATTEMPTS,
  PURGE_EVERY_TICKS,
  process_one_job,
  purge_expired,
} from "./application/jobs.mjs";
import * as schemas from "./schemas.mjs";

export const routes = [...adminEsgRoutes];
export {
  fail_job,
  JOB_HANDLERS,
  MAX_ATTEMPTS,
  PURGE_EVERY_TICKS,
  process_one_job,
  purge_expired,
  schemas,
};
