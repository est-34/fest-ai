# REST API 계약 — FESTAI

- **진입점·원본**: 기본 경로는 `/api/v1`이며 API 문서 조회와 수동 호출은 FastAPI 기본 Swagger UI(`/docs`)에서 한다. 원본은 [앱 진입점](../../backend/app/main.py) · [라우터](../../backend/app/routes) · [공통 입력 모델](../../backend/app/schemas.py) · [HTTP 의존성](../../backend/app/deps.py) · [인증 구현](../../backend/app/security.py)이다.
- **인증·멱등성·헤더**: 운영 사용자 인증과 익명 방문 세션 인증을 분리하고 라우트별 역할·축제 범위를 검사한다(401은 Bearer 인증 안내, 인증·개인 데이터 응답은 무캐시, 405 `Allow` 등 프로토콜 헤더 보존). 쓰기 경로의 `Idempotency-Key`·`If-Match`는 라우터가 정의하며 재생된 멱등 요청은 `Idempotency-Replayed` 헤더로 표시한다.
- **응답·오류 형식**: [HTTP 헬퍼](../../backend/app/http.py) 성공 형식은 camelCase 키의 `{data, page?, meta}`(204·파일 내보내기 제외)이며, 라우팅 오류(404·405)·입력 검증 오류(400)를 포함한 모든 오류는 `{error: {code, message, details, retryable}, meta: {requestId, serverTime}}`을 따른다.
- **선택 음성 런타임 API**: 별도 프로세스([server.py](../../backend/voice/server.py), 자체 `/docs`·`/openapi.json` 제공, `/api/v1` 미사용; 실행·검증: [음성 런타임](../development/setup.md#음성-런타임-시작하기) · [테스트 안내](../development/setup.md#음성-런타임-테스트))로 `GET /health`(설정·모델 `ready`·캐시 크기)와 `POST /v1/speech/synthesize`(`text` 1~2,000자, `language` 기본 `ko-KR`, `provider` 기본 `cosyvoice3` → `audioBase64`, `mimeType: audio/wav`, `provider`; 미지원 provider 501·합성 실패 503, FastAPI 기본 `{detail}` 형식)를 제공한다.

## API 접속

로컬 서버를 시작한 뒤 [FastAPI Swagger UI](http://localhost:8000/docs)에서 `GET /health/live`로 서버 상태를, `GET /health/ready`로 DB 연결을 포함한 준비 상태를 확인한다. 실행 중인 서버의 명세는 [OpenAPI](http://localhost:8000/openapi.json)에서 확인한다.

[데모 데이터](../development/setup.md#데모-계정과-시드)가 있으면 `GET /api/v1/public/festivals/{festival_code}`의 `festival_code`에 `EST34-2026`을 입력한다. 같은 코드로 프로그램(`/programs`)과 혼잡도(`/crowd`)도 조회할 수 있다. 음성 서버는 [음성 런타임의 Swagger UI](http://127.0.0.1:8100/docs)에서 `GET /health`로 확인한다.

[기술 구조](../architecture/overview.md) · [검증 기준](../development/verification.md)
