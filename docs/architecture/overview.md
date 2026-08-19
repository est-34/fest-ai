# 기술 구조 — FESTAI

[요구사항](../features/requirements.md) · [디자인 기준](../features/design.md) · [검증 기준](../development/verification.md) · [README](../../README.md)

## 아키텍처와 경계

```mermaid
flowchart LR
    UI[방문객 · 운영자 · 참여 업체 화면] --> API[Next.js REST API]
    API --> M[도메인 모듈]
    W[보고서 생성 · 개인정보 파기 워커] --> M
    M --> U[UnitOfWork]
    U --> DB[(PostgreSQL)]
```

### 아키텍처 결정

- Next.js App Router가 React 화면과 REST API를 함께 제공한다. `frontend/src/app/api/v1/[...path]/route.ts`가 공통 디스패처(`frontend/src/server/api.mjs`)를 통해 7개 도메인 모듈(`identity`, `festival`, `engagement`, `commerce`, `operations`, `esg`, `privacy`)의 핸들러를 실행하고 `pg`로 PostgreSQL에 직접 연결한다. 기존 웹 주소 `/api/backend/*`도 같은 핸들러를 사용한다.
- 보고서 생성과 개인정보 보존 기간 파기 워커(`frontend/src/server/worker.mjs`)도 같은 Node.js 모듈러 모놀리스의 `esg`·`privacy` 모듈과 `UnitOfWork`를 공유한다. `backend/`는 SQL 마이그레이션·데모 시드·HTTP 통합 테스트만 유지하며 별도 Python API나 워커 프로세스는 필요 없다.

### 트랜잭션과 외부 호출

- 프로세스 간 요청 제한은 PostgreSQL 원자적 카운터로, Alan reset+질문은 전용 연결 advisory lock으로 조정한다(AI 연결 풀은 업무 풀과 분리하고 대기 한도 부여).
- 외부 AI 호출은 조회 트랜잭션 종료 후(`uow.commit()`) 실행하며 결과 저장 시 세션·권한을 재검증한다. 공통 감사·수정·멱등성·페이지네이션은 `frontend/src/server/shared/application/`과 `UnitOfWork` 포트를 통해 단일 트랜잭션으로 묶는다.
- 플로깅·다회용기 API는 서버 발급 QR 코드로 세션을 조회하고 축제·역할·멱등성·반납 중복을 검사한다(프론트는 TanStack Query로 서버 기록만 조회).

### 조회와 UI 공유

- 공개 축제·ESG·예약·내보내기 잡의 원본 쿼리는 공유하며 화면별 변환·갱신 주기·오류 대체는 소비자가 유지한다. 프론트는 쿠폰 폼·활동 안내·방문객 QR UI만 공유한다.

## 소스 구조

- 화면과 API 진입점은 `frontend/src/app/`, 모듈러 모놀리스 서버는 `frontend/src/server/`에 둔다. 각 도메인 모듈(`modules/<domain>/`)은 `domain.mjs`, `schemas.mjs`, `application/(유스케이스)`, `adapters/(http·postgres)`, 공개 파사드 `api.mjs`로 구성한다.
- 모듈 간 참조는 각 모듈의 `api.mjs`만 허용하며 순환 의존성을 금지한다. 공통 커널은 `frontend/src/server/shared/`, 기술 어댑터(PostgreSQL·Alan AI·JWT·PDF/DOCX 내보내기)는 `frontend/src/server/infrastructure/`, 조합 루트(`UnitOfWork`·라우트·스키마 결선)는 `frontend/src/server/bootstrap.mjs`에 둔다. 경계는 Biome `noRestrictedImports`와 `frontend/tests/architecture.test.mjs`로 검증한다.
- DB 무결성은 단방향 마이그레이션과 CHECK·트리거로 보강한다.
- 실행·배포 안내: [백엔드](../../README.md#백엔드) · [프론트엔드](../../README.md#프론트엔드) · [배포 가이드](../operations/deploy.md#api와-워커)

## REST API 계약

요청과 응답 규칙은 [REST API 계약](../api/README.md)에서 확인한다. [계약 테스트](../../backend/tests/test_openapi_contract.py)로 Next.js의 `/openapi.json` 결정성과 `/docs` 제공을 검증한다.

## 공급망 보안

- **공급망·정적 보안 자동화**: [Dependabot](../../.github/dependabot.yml)은 보안 업데이트 PR만 생성하고, [보안 워크플로](../../.github/workflows/security.yml)가 최소 권한으로 CodeQL(Python·JS/TS), Gitleaks 비밀 스캔, Trivy 파일시스템·Dockerfile 스캔을 실행한다.
- Gitleaks는 전체 Git 이력을 검사한다. 과거 커밋의 테스트 데이터로 확인된 오탐은 [`.gitleaksignore`](../../.gitleaksignore)에 개별 탐지 지문을 기록한다.

## 남은 작업과 리스크

### 단계별 계획

1. 아래 리스크의 해결 방식·제공자를 확정한다.
2. [현재 제외 기능](../features/requirements.md#범위) 확대 시 요구사항·완료 기준을 먼저 정의한다.

| 항목 | 현재 제약·대기 이유 | 재개 조건·작업 |
| --- | --- | --- |
| PDF 한글 출력 | 표준 14폰트 한글 손실을 DOCX·`textLossWarning`으로 안내 | 한글 폰트 임베딩 보완 후 출력 검증 |
| 증빙 파일 | 저장소·악성코드 검사 제공자 미확정 | 제공자·범위 확정 후 요구사항·연동 설계 정의 |
