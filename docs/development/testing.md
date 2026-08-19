# 백엔드와 프론트엔드 검사 — FESTAI

검증 범위: [검증 기준](verification.md#검증-전략).

## 백엔드 테스트

루트의 `mise run test:backend`는 `DATABASE_URL`에 연결해 DB 이름이 `_test`로 끝나는지 확인한 뒤 Next.js를 빌드하고 실제 로컬 서버를 띄워 테스트를 실행합니다. pytest를 직접 실행해도 API 픽스처가 마이그레이션·시드 전에 연결된 DB 이름의 `_test` 접미사를 확인합니다.

`backend/`에서 전용 로컬 PostgreSQL 테스트 DB(`DATABASE_URL`)로 실행합니다(픽스처가 마이그레이션·시드·잡을 처리하므로 워커 미실행, DB 미연결 스킵은 미통과, 데이터 생성 주의; 상세: [tests](../../backend/tests)).

```bash
pnpm --dir ../frontend run build
uv run --locked python -m pytest -q
uv run --locked python -m compileall -q app scripts tests
```

스모크 검사는 별도 로컬 데모 DB에서만 실행합니다. [시작하기](../../README.md#시작하기)에 따라 Next.js와 워커를 먼저 실행합니다. 검사 중 콘텐츠·예약 관련 기준정보·티켓·보고서가 생성됩니다.

```bash
API_URL=http://127.0.0.1:3000/api/v1 uv run --locked python -m scripts.smoke
```

## 프론트엔드 테스트

`frontend/`에서 실행합니다(사전 빌드 불필요; 상세: [tests](../../frontend/tests)).

```bash
pnpm test && pnpm run lint && pnpm run build
```
