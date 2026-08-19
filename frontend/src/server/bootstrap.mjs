import * as ai from "./infrastructure/ai.mjs";
import { settings } from "./infrastructure/config.mjs";
import { DatabaseSession, pool } from "./infrastructure/db.mjs";
import * as esg_export from "./infrastructure/esg_export.mjs";
import { device_key } from "./infrastructure/security.mjs";
import * as tokens from "./infrastructure/tokens.mjs";
import { PostgresBusinessesRepository } from "./modules/commerce/adapters/postgres/businesses.mjs";
import { PostgresMerchantRepository } from "./modules/commerce/adapters/postgres/merchant.mjs";
import * as commerce from "./modules/commerce/api.mjs";
import { PostgresActivitiesRepository } from "./modules/engagement/adapters/postgres/activities.mjs";
import { PostgresBookingsRepository } from "./modules/engagement/adapters/postgres/bookings.mjs";
import { PostgresContextRepository } from "./modules/engagement/adapters/postgres/context.mjs";
import { PostgresRewardsRepository } from "./modules/engagement/adapters/postgres/rewards.mjs";
import { PostgresVisitorRepository } from "./modules/engagement/adapters/postgres/visitor.mjs";
import * as engagement from "./modules/engagement/api.mjs";
import { PostgresAdminEsgRepository } from "./modules/esg/adapters/postgres/admin_esg.mjs";
import { PostgresJobsRepository } from "./modules/esg/adapters/postgres/jobs.mjs";
import * as esg from "./modules/esg/api.mjs";
import { PostgresAdminContentRepository } from "./modules/festival/adapters/postgres/admin_content.mjs";
import { PostgresAdminCoreRepository } from "./modules/festival/adapters/postgres/admin_core.mjs";
import { PostgresPublicRepository } from "./modules/festival/adapters/postgres/public.mjs";
import * as festival from "./modules/festival/api.mjs";
import { PostgresAuthRepository } from "./modules/identity/adapters/postgres/auth.mjs";
import { PostgresMembershipsRepository } from "./modules/identity/adapters/postgres/memberships.mjs";
import * as identity from "./modules/identity/api.mjs";
import { PostgresAdminDocumentsRepository } from "./modules/operations/adapters/postgres/admin_documents.mjs";
import { PostgresAdminOpsRepository } from "./modules/operations/adapters/postgres/admin_ops.mjs";
import { PostgresInsightsRepository } from "./modules/operations/adapters/postgres/insights.mjs";
import * as operations from "./modules/operations/api.mjs";
import { PostgresPrivacyRepository } from "./modules/privacy/adapters/postgres/privacy.mjs";
import * as privacy from "./modules/privacy/api.mjs";
import { PostgresAuditRepository } from "./shared/adapters/postgres/audit.mjs";
import { PostgresCommonRepository } from "./shared/adapters/postgres/common.mjs";
import { PostgresIdempotencyRepository } from "./shared/adapters/postgres/idempotency.mjs";
import { PostgresNotificationsRepository } from "./shared/adapters/postgres/notifications.mjs";

const tokenPort = { ...tokens, device_key };

const REPOSITORIES = {
  audit: PostgresAuditRepository,
  common: PostgresCommonRepository,
  idempotency: PostgresIdempotencyRepository,
  notifications: PostgresNotificationsRepository,
  auth: PostgresAuthRepository,
  memberships: PostgresMembershipsRepository,
  admin_core: PostgresAdminCoreRepository,
  admin_content: PostgresAdminContentRepository,
  public: PostgresPublicRepository,
  activities: PostgresActivitiesRepository,
  bookings: PostgresBookingsRepository,
  rewards: PostgresRewardsRepository,
  visitor: PostgresVisitorRepository,
  context: PostgresContextRepository,
  businesses: PostgresBusinessesRepository,
  merchant: PostgresMerchantRepository,
  admin_ops: PostgresAdminOpsRepository,
  admin_documents: PostgresAdminDocumentsRepository,
  insights: PostgresInsightsRepository,
  admin_esg: PostgresAdminEsgRepository,
  jobs: PostgresJobsRepository,
  privacy: PostgresPrivacyRepository,
};

export class UnitOfWork {
  constructor(session = new DatabaseSession()) {
    this.session = session;
    this.ai = ai;
    this.tokens = tokenPort;
    this.exports = esg_export;
    this.policy = settings;
  }

  commit() {
    return this.session.commit();
  }

  savepoint(work) {
    return this.session.savepoint(work);
  }

  close(command) {
    return this.session.close(command);
  }
}

Object.defineProperties(
  UnitOfWork.prototype,
  Object.fromEntries(
    Object.entries(REPOSITORIES).map(([name, Repository]) => [
      name,
      {
        enumerable: true,
        configurable: true,
        /** @this {UnitOfWork} */
        get() {
          const instance = new Repository(this.session);
          Object.defineProperty(this, name, {
            value: instance,
            enumerable: true,
            configurable: true,
          });
          return instance;
        },
      },
    ]),
  ),
);

export async function withUnitOfWork(work, targetPool = pool) {
  const uow = new UnitOfWork(new DatabaseSession(targetPool));
  try {
    return await work(uow);
  } finally {
    await uow.close();
  }
}

export const modules = {
  identity,
  festival,
  engagement,
  commerce,
  operations,
  esg,
  privacy,
};

export const routes = [
  ...identity.routes,
  ...festival.routes,
  ...engagement.routes,
  ...commerce.routes,
  ...operations.routes,
  ...esg.routes,
  ...privacy.routes,
];

export const schemas = {
  ...identity.schemas,
  ...festival.schemas,
  ...engagement.schemas,
  ...commerce.schemas,
  ...operations.schemas,
  ...esg.schemas,
  ...privacy.schemas,
};
