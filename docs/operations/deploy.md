# 배포 가이드 — FESTAI

[문서 목차](../README.md) · [백엔드 시작하기](../../README.md#백엔드) · [프론트엔드 시작하기](../../README.md#프론트엔드)

## 배포 순서

1. PostgreSQL 연결과 [서버 설정](#api와-워커)을 준비한다.
2. `backend/`에서 `uv run --locked --env-file .env python -m scripts.migrate`를 실행한다. 운영 DB에 데모 시드를 실행하면 계정 비밀번호가 초기화되므로 사용하지 않는다.
3. Next.js와 전용 워커를 배포하고 [배포 후 확인](#마이그레이션과-배포-후-확인)을 진행한다.

## 백엔드

### Docker

`frontend/Dockerfile.worker`의 기본 명령은 Node.js 전용 워커(`src/server/worker.mjs`)다. `frontend/`에서 빌드하며 컨테이너가 접근할 수 있는 PostgreSQL 주소를 환경 변수 파일에 설정한다.

```bash
docker build -f Dockerfile.worker -t festai-worker .
docker run --rm --env-file .env.local festai-worker
```

### API와 워커

- 기존 API 서버의 `DATABASE_URL`, `JWT_SECRET`, 토큰 만료 시간, 로그인 잠금, Alan 설정을 [Next.js 서버 환경](../../frontend/.env.example)으로 옮긴다. 운영에서는 `ENVIRONMENT=production`과 32자 이상의 무작위 `JWT_SECRET`을 사용한다. 기존 액세스 토큰을 유지하려면 같은 키를 사용한다. 서버 비밀값에는 `NEXT_PUBLIC_`을 붙이지 않는다.
- API 호스트 설정은 필요 없다. 웹 앱은 `/api/backend/*`, 기존 REST 클라이언트는 Next.js 호스트의 `/api/v1/*`를 사용한다. 별도 API 호스트를 유지하면 해당 경로와 `/health/*`, `/docs`, `/openapi.json`을 Next.js로 연결한다.
- 직접 연결 시 `TRUST_PROXY_HEADERS=false`로 둔다. 신뢰하는 프록시가 `X-Forwarded-For`를 실제 접속자 IP로 덮어쓸 때만 활성화한다.
- Next.js API와 Node.js 워커는 같은 [서버 환경](../../frontend/.env.example)(`DATABASE_URL`, `RECOMMENDATION_EVENT_RETENTION_DAYS`, `IDEMPOTENCY_RETENTION_DAYS`, `VISITOR_SESSION_RETENTION_DAYS`)을 사용한다. 워커는 `frontend/`에서 `pnpm run worker`로 별도 실행하고 HTTP 헬스체크를 설정하지 않는다. SIGTERM/SIGINT를 받으면 처리 중인 트랜잭션을 마치고 종료한다.

### 다중 프로세스와 DB 연결

요청 제한은 PostgreSQL 원자적 카운터로, Alan 초기화와 질문은 트랜잭션 advisory lock으로 조정한다. Alan 캐시와 장애 차단기는 각 프로세스에 둔다. DB 연결 예산은 `Next.js 프로세스 수 × (업무 풀 최대 10 + AI 전용 최대 1) + 워커 풀`로 산정한다. PgBouncer는 `transaction` 또는 `session` 모드를 사용한다.

### 마이그레이션과 배포 후 확인

전체 마이그레이션([011_architecture.sql](../../backend/db/migrations/011_architecture.sql) 포함) 적용 시 기존 방문객 세션에도 활동 연결 코드가 발급된다(인증 토큰이 아니며 조회는 세션 인증, 현장 처리는 운영자 역할·축제 범위 검사 수행; 구 브라우저 데모 기록은 미적립). 배포 후 플로깅 등록→원장 조회, 용기 대여→반납→1회 적립, 보고서 잡 완료와 `/docs`를 확인한다.

## 프론트엔드

로컬과 CI는 [mise.toml](../../mise.toml)의 Node.js 버전을 사용한다. Vercel은 [package.json](../../frontend/package.json)의 `engines.node`에 따라 24.x를 사용하며 [마이너·패치 버전을 자동으로 갱신한다](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).

`frontend/` 기준 로컬 프로덕션 실행은 `pnpm run build && pnpm run start`, Vercel 배포는 `pnpm dlx vercel` 또는 GitHub 연동(Root Directory: `frontend`)을 사용한다.

```dotenv
NEXT_PUBLIC_FESTIVAL_CODE=EST34-2026
```

지도·번역 키는 [frontend/.env.example](../../frontend/.env.example)을 참고하며 환경 변수 변경 후 재배포한다. 제약 및 후속 과제는 [남은 작업과 리스크](../architecture/overview.md#남은-작업과-리스크)를 따른다.
