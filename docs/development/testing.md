# 백엔드와 프론트엔드 검사 — FESTAI

검증 범위: [검증 기준](verification.md#검증-전략).

## 백엔드 테스트

루트의 `mise run test:backend`는 `DATABASE_URL`에 연결해 DB 이름이 `_test`로 끝나는지 확인한 뒤 테스트를 실행합니다. 아래 개별 명령은 이 확인을 생략하므로 DB를 먼저 확인합니다.

`backend/`에서 전용 로컬 PostgreSQL 테스트 DB(`DATABASE_URL`)로 실행합니다(픽스처가 마이그레이션·시드·잡을 처리하므로 워커 미실행, DB 미연결 스킵은 미통과, 데이터 생성 주의; 상세: [tests](../../backend/tests)).

```bash
uv run --locked python -m pytest -q
uv run --locked python -m compileall -q app scripts tests
API_URL=http://127.0.0.1:8000/api/v1 uv run --locked python -m scripts.smoke  # 실행 중인 API 필요
```

## 프론트엔드 테스트

`frontend/`에서 실행합니다(사전 빌드 불필요; 상세: [tests](../../frontend/tests)).

```bash
pnpm test && pnpm run lint && pnpm run build
```
