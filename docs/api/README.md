# REST API 계약 — FESTAI

- Next.js가 `/api/v1`과 기존 클라이언트 경로 `/api/backend`에서 같은 업무 API를 처리한다. [도메인 모듈](../../frontend/src/server/modules)별 HTTP 어댑터와 입력 스키마를 [조합 루트](../../frontend/src/server/bootstrap.mjs)에서 통합한다.
- 웹 클라이언트는 `fetch` 래퍼(`frontend/src/shared/lib/api.ts`)를 사용한다. Next.js 라우트 핸들러가 `frontend/src/server/api.mjs`의 공통 디스패처를 통해 각 메서드와 경로를 도메인 핸들러에 연결하므로 기존 HTTP 클라이언트도 같은 검증과 업무 로직을 거친다.
- **인증·멱등성·헤더**: 운영 사용자 인증과 익명 방문 세션 인증을 분리하고 라우트별 역할·축제 범위를 검사한다(401은 Bearer 인증 안내, 인증·개인 데이터 응답은 무캐시, 405 `Allow` 등 프로토콜 헤더 보존). 쓰기 경로의 `Idempotency-Key`·`If-Match`는 라우터가 정의하며 재생된 멱등 요청은 `Idempotency-Replayed` 헤더로 표시한다. 전환 전에 저장된 요청도 같은 키와 본문으로 재시도할 수 있다.
- **응답·오류 형식**: [HTTP 어댑터](../../frontend/src/server/shared/adapters/http/http.mjs) 성공 형식은 camelCase 키의 `{data, page?, meta}`(204·파일 내보내기 제외)이며, 라우팅 오류(404·405)·입력 검증 오류(400)를 포함한 모든 오류는 `{error: {code, message, details, retryable}, meta: {requestId, serverTime}}`을 따른다.

## API 접속

로컬 서버를 시작한 뒤 [Scalar 1.89.0](http://localhost:3000/docs)에서 `GET /health/live`로 서버 상태를, `GET /health/ready`로 DB 연결을 포함한 준비 상태를 확인한다. 실행 중인 서버의 명세는 [OpenAPI](http://localhost:3000/openapi.json)에서 확인한다.

[데모 데이터](../development/setup.md#데모-계정과-시드)가 있으면 `GET /api/v1/public/festivals/{festival_code}`의 `festival_code`에 `EST34-2026`을 입력한다. 같은 코드로 프로그램(`/programs`)과 혼잡도(`/crowd`)도 조회할 수 있다.

[기술 구조](../architecture/overview.md) · [검증 기준](../development/verification.md)
