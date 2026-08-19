# 검증 기준 — FESTAI

[요구사항](../features/requirements.md) · [기술 구조](../architecture/overview.md) · [실행 명령](../../README.md#테스트)

## 검증 전략

CI는 전용 PostgreSQL 백엔드 테스트와 프론트엔드 테스트·lint·빌드를 실행하며([백엔드 테스트](testing.md#백엔드-테스트) · [프론트엔드 테스트](testing.md#프론트엔드-테스트)), 음성 모델과 외부 서비스는 수동 점검한다.

- 통합 테스트는 실제 Next.js 서버 두 개와 PostgreSQL, 로컬 Alan 모의 서버로 API·동시성·외부 I/O·롤백을 검증한다.
- 웹 테스트는 도메인·집계·AI·SQL·모듈러 모놀리스 헥사고날 경계(`frontend/tests/architecture.test.mjs`)·워커/내보내기 및 다국어 사전을 검증한다.
- 스모크: [완료 기준](../features/requirements.md#완료-기준) E2E 흐름 확인.

## 동시성·SQL 검증

- [test_architecture.py](../../backend/tests/test_architecture.py): 프로세스 간 요청 제한 원자성, Alan advisory lock 경합, 외부 AI 호출 전 업무 DB 커넥션 반환 및 응답 후 세션 재검증을 검증한다.
- [test_sql_queries.py](../../backend/tests/test_sql_queries.py): 타입 미지정 `%s IS NULL` SQL 파라미터 금지를 검사한다. [서버 단위 테스트](../../frontend/tests/server.test.mjs)는 `versions_by_item` 단일 쿼리 집계를 검증한다.

## 화면 검증

기본 뷰포트(브라우저 UI 제외): 데스크톱 `1920×1080`, 모바일 `360×784` CSS px.

- 본문 넘침·하단 메뉴·긴 라벨·폼과 다크·고대비·큰 글씨·모션 감소 모드의 선택·오류·포커스 구분을 확인한다(기능은 [검증 전략](#검증-전략) 참조).
- 캡처는 로컬 데모 데이터로 개인정보·비밀키 없이 촬영해 README 사용본만 보관하며, 변경 시 커밋·해상도·데이터 조건을 PR에 기록한다.

## UX 흐름 회귀 검증

- `frontend/tests/visitor-flow.test.mjs`: 하위 화면 직접 진입 후 홈·ESG 복귀, 빈 내 예약에서 탐색 이동, 예약 성공 후 내 예약 전환 검증(화면 계약 검사이며 API 예약 성공을 대체하지 않음).
- 예약 탭 키보드 전환, 긴 프로그램명·44px 인원 선택, 오류 재시도, 다국어·큰 글씨 버튼 넘침을 함께 확인한다.

## API 계약 검증

API 변경 시 [REST API 계약](../api/README.md)의 정상·거부·오류·상태/헤더를 검사하고, [test_openapi_contract.py](../../backend/tests/test_openapi_contract.py)로 Next.js의 `/openapi.json` 결정성과 `/docs` 제공을 검증한다.
