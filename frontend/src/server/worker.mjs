import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { withUnitOfWork } from "./bootstrap.mjs";
import { createPool } from "./infrastructure/db.mjs";
import {
  PURGE_EVERY_TICKS,
  process_one_job,
  purge_expired,
} from "./modules/esg/api.mjs";

export function processOneJob(targetPool) {
  return withUnitOfWork((uow) => process_one_job(uow), targetPool);
}

export async function purgeExpired(targetPool) {
  const { counts, stale } = await withUnitOfWork(
    (uow) => purge_expired(uow),
    targetPool,
  );
  console.info(
    "개인정보 파기:",
    JSON.stringify(counts),
    `만료 세션 ${stale}건`,
  );
  return { counts, stale };
}

export async function drainJobs(targetPool) {
  let processed = 0;
  while (await processOneJob(targetPool)) processed++;
  return processed;
}

/**
 * @param {any} targetPool
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function runDaemon(targetPool, options = {}) {
  const { signal } = options;
  let ticks = 0;
  while (!signal?.aborted) {
    try {
      await delay(1000, undefined, { signal });
    } catch {
      break;
    }
    ticks++;
    try {
      while (!signal?.aborted && (await processOneJob(targetPool))) {
        // 대기 작업이 없을 때까지 순회한다.
      }
      if (ticks % PURGE_EVERY_TICKS === 0) {
        await purgeExpired(targetPool);
      }
    } catch (error) {
      console.error("잡 워커 순회 실패", error);
    }
  }
}

async function main() {
  const mode = process.argv[2] ?? "--daemon";
  const workerPool = createPool({ application_name: "festai-worker" });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    if (mode === "--once") {
      const ran = await processOneJob(workerPool);
      process.stdout.write(`${ran}\n`);
    } else if (mode === "--drain") {
      const count = await drainJobs(workerPool);
      process.stdout.write(`${count}\n`);
    } else if (mode === "--purge") {
      const result = await purgeExpired(workerPool);
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } else if (mode === "--daemon") {
      await runDaemon(workerPool, { signal: controller.signal });
    } else {
      throw new Error(`알 수 없는 워커 모드입니다: ${mode}`);
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await workerPool.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
