import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { UnitOfWork } from "../src/server/bootstrap.mjs";

const SRC_ROOT = path.resolve("src");
const SERVER_ROOT = path.join(SRC_ROOT, "server");
const MODULES_ROOT = path.join(SERVER_ROOT, "modules");

const IMPORT_RE =
  /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function walk(dir, extensions) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full, extensions));
    else if (extensions.some((ext) => full.endsWith(ext))) files.push(full);
  }
  return files;
}

function importsOf(file) {
  const text = readFileSync(file, "utf8");
  const specs = [];
  for (const match of text.matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2];
    if (spec) specs.push(spec);
  }
  return specs;
}

function resolveRelative(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  return path.relative(SERVER_ROOT, path.resolve(path.dirname(fromFile), spec));
}

function moduleNameOf(relPath) {
  const match = /^modules\/([^/]+)\//.exec(relPath);
  return match ? match[1] : null;
}

test("모듈러 모놀리스: 타 모듈은 반드시 공개 api.mjs로만 참조하고 순환 의존성이 없다", () => {
  const serverFiles = walk(SERVER_ROOT, [".mjs"]);
  const moduleNames = readdirSync(MODULES_ROOT).filter((name) =>
    statSync(path.join(MODULES_ROOT, name)).isDirectory(),
  );
  assert.deepEqual(moduleNames.sort(), [
    "commerce",
    "engagement",
    "esg",
    "festival",
    "identity",
    "operations",
    "privacy",
  ]);

  const graph = Object.fromEntries(
    moduleNames.map((name) => [name, new Set()]),
  );
  for (const file of serverFiles) {
    const rel = path.relative(SERVER_ROOT, file);
    const owner = moduleNameOf(rel);
    for (const spec of importsOf(file)) {
      const target = resolveRelative(file, spec);
      if (!target) continue;
      const targetModule = moduleNameOf(target);
      if (!targetModule) continue;
      if (owner === targetModule) continue;
      if (rel === "bootstrap.mjs") continue;
      assert.equal(
        target,
        `modules/${targetModule}/api.mjs`,
        `${rel}은 ${targetModule} 내부(${target}) 대신 api.mjs만 import해야 합니다.`,
      );
      if (owner) graph[owner].add(targetModule);
    }
  }

  // 모듈 의존성 그래프는 순환이 없는 DAG여야 한다.
  const visiting = new Set();
  const visited = new Set();
  function dfs(node, trail) {
    if (visiting.has(node)) {
      assert.fail(`모듈 순환 의존성 발견: ${[...trail, node].join(" -> ")}`);
    }
    if (visited.has(node)) return;
    visiting.add(node);
    for (const next of graph[node]) dfs(next, [...trail, node]);
    visiting.delete(node);
    visited.add(node);
  }
  for (const name of moduleNames) dfs(name, []);
});

test("헥사고날 계층 경계: domain·application·adapters(http/postgres) 의존성 방향을 준수한다", () => {
  const serverFiles = walk(SERVER_ROOT, [".mjs"]);
  for (const file of serverFiles) {
    const rel = path.relative(SERVER_ROOT, file);
    const specs = importsOf(file);
    for (const spec of specs) {
      const target = resolveRelative(file, spec);
      if (
        rel.startsWith("shared/domain/") ||
        /^modules\/[^/]+\/domain\.mjs$/.test(rel)
      ) {
        assert.ok(
          target?.startsWith("shared/domain/"),
          `도메인 계층 ${rel}은 shared/domain만 참조해야 합니다 (${spec}).`,
        );
      }
      if (
        rel.startsWith("shared/application/") ||
        /^modules\/[^/]+\/application\//.test(rel)
      ) {
        assert.ok(
          !["pg", "jose", "node:crypto", "node:zlib"].includes(spec),
          `애플리케이션 계층 ${rel}은 런타임 기술 모듈(${spec})을 직접 참조할 수 없습니다.`,
        );
        if (target) {
          assert.ok(
            !target.startsWith("infrastructure/") &&
              !target.includes("/adapters/"),
            `애플리케이션 계층 ${rel}은 infrastructure/adapters(${target})를 참조할 수 없습니다.`,
          );
        }
      }
      if (/^modules\/[^/]+\/adapters\/http\//.test(rel)) {
        assert.notEqual(spec, "pg");
        if (target) {
          assert.ok(
            !target.startsWith("infrastructure/") &&
              !target.includes("/adapters/postgres/"),
            `HTTP 어댑터 ${rel}은 Postgres 어댑터나 infrastructure(${target})를 직접 참조할 수 없습니다.`,
          );
        }
      }
      if (/^modules\/[^/]+\/adapters\/postgres\//.test(rel)) {
        if (target) {
          assert.ok(
            !target.includes("/adapters/http/") &&
              !target.includes("/application/"),
            `Postgres 어댑터 ${rel}은 HTTP 어댑터나 application(${target})을 참조할 수 없습니다.`,
          );
        }
      }
      if (rel.startsWith("shared/") && target) {
        assert.ok(
          !target.startsWith("modules/"),
          `shared 계층 ${rel}은 도메인 모듈(${target})을 참조할 수 없습니다.`,
        );
      }
    }
  }
});

test("프론트엔드 UI는 서버 내부를 직접 참조하지 않으며 Next.js 진입점만 api/openapi를 연결한다", () => {
  const uiFiles = walk(SRC_ROOT, [".ts", ".tsx", ".mjs"]).filter(
    (file) => !file.startsWith(SERVER_ROOT + path.sep),
  );
  for (const file of uiFiles) {
    const rel = path.relative(SRC_ROOT, file);
    for (const spec of importsOf(file)) {
      if (!spec.startsWith("@/server/")) continue;
      assert.ok(
        rel.startsWith("app/") &&
          ["@/server/api.mjs", "@/server/openapi.mjs"].includes(spec),
        `${rel}은 서버 진입점(@/server/api.mjs, @/server/openapi.mjs) 외에 ${spec}을 참조할 수 없습니다.`,
      );
    }
  }
});

test("UnitOfWork 결선: 애플리케이션이 호출하는 모든 포트와 메서드가 UnitOfWork에 존재한다", () => {
  const uow = new UnitOfWork({
    execute() {
      throw new Error("unused");
    },
  });
  for (const file of walk(SERVER_ROOT, [".mjs"])) {
    const rel = path.relative(SERVER_ROOT, file);
    const src = readFileSync(file, "utf8");
    for (const match of src.matchAll(
      /\buow\.([a-zA-Z0-9_]+)(?:\.([a-zA-Z0-9_]+))?/g,
    )) {
      const [, prop, member] = match;
      assert.ok(prop in uow, `${rel}: uow.${prop}가 UnitOfWork에 없습니다.`);
      if (member && prop !== "session") {
        assert.ok(
          member in uow[prop] || uow[prop][member] !== undefined,
          `${rel}: uow.${prop}.${member}가 포트 구현에 없습니다.`,
        );
      }
    }
  }
});
