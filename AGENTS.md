# FESTAI 작업 지침

## 프로젝트 범위

지역 축제 방문객·운영자·참여 업체를 위한 서비스다. Next.js 웹 앱, 모듈러 모놀리스 REST API와 Node.js 워커는 `frontend/`, DB 마이그레이션·데모 시드와 HTTP 통합 테스트는 `backend/`에서 관리한다.

## 작업별 참고 문서

<!-- doc-standard:start — check_docs.py --sync로 동기화한다. 이 구간은 직접 고치지 않는다. -->
작업 전 [요구사항](docs/features/requirements.md)과 [기술 구조](docs/architecture/overview.md)를 순서대로 읽는다. 두 문서가 충돌하면 요구사항을 우선한다.

[문서 목차](docs/README.md)에서 작업에 필요한 자료를 찾고, 문서를 수정할 때는 [작성·관리 기준](docs/development/documentation.md)을 따른다.
<!-- doc-standard:end -->

화면과 접근성은 [디자인 기준](docs/features/design.md), 서버 연동은 [API 계약](docs/api/README.md), 배포는 [운영 가이드](docs/operations/deploy.md)를 확인한다.

## 변경 규칙

- 동작을 바꿀 때는 관련 명세를 먼저 갱신하고 테스트를 함께 수정한다.
- API와 워커가 같은 DB를 사용한다. 계정 비밀번호를 초기화하는 [시드](docs/development/setup.md#데모-계정과-시드)는 로컬 데모 DB에서만 실행한다.

## 실행과 검증

루트에서 `mise tasks`로 [작업 목록](mise.toml)을 확인하고 `mise run check`로 기본 검사를 실행한다. DB는 아래 테스트 전용 설정을 사용한다.

[시작하기](README.md#시작하기)와 [테스트](README.md#테스트)를 기준으로 변경 범위에 맞게 검증한다.

백엔드는 전용 테스트 DB를 지정한 뒤 루트에서 `mise run test:backend`를 실행한다. 웹 앱은 `frontend/`에서 `pnpm test`를 실행한다. [전체 검사 절차](docs/development/testing.md)를 참고한다.

문서 변경 후 루트에서 `mise run docs`로 링크·제목·등록 여부를 확인한다.

## 완료 기준

DB 연결 실패로 건너뛴 검사는 미검증으로 표시한다. 실행한 검사와 결과, 확인하지 못한 항목을 보고한다.
