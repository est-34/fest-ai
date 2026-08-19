import assert from "node:assert/strict";
import { test } from "node:test";

test("Alan 일시 오류는 재시도하고 성공한 브리핑만 재사용한다", async (t) => {
  Object.assign(process.env, {
    ENABLE_EXTERNAL_AI: "true",
    ALAN_CLIENT_ID: "local-test",
    ALAN_QUESTION_URL: "http://localhost/question",
    ALAN_MAX_RETRIES: "1",
    BRIEFING_CACHE_SECONDS: "120",
  });
  const { briefing } = await import("../src/server/infrastructure/ai.mjs");
  t.mock.method(globalThis.festAlanPool, "connect", async () => ({
    query: async () => ({ rows: [{ locked: true }] }),
    release() {},
  }));
  const statuses = [503, 200, 414, 200];
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(new URL(url).pathname);
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json(
      { answer: "안내입니다. 두 번째 문장입니다." },
      { status: statuses.shift() },
    );
  });
  assert.equal(await briefing("요약", ["공지"]), "안내입니다.");
  assert.equal(await briefing("요약", ["공지"]), "안내입니다.");
  assert.deepEqual(calls, ["/reset-state", "/question", "/question"]);
  assert.equal(await briefing("요약", ["변경"]), null);
  assert.equal(await briefing("요약", ["변경"]), "안내입니다.");
  assert.deepEqual(calls.slice(3), [
    "/reset-state",
    "/question",
    "/reset-state",
    "/question",
  ]);
});
