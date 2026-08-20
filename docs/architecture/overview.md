# 기술 구조 — FESTAI

[요구사항](../features/requirements.md) · [디자인 기준](../features/design.md) · [검증 기준](../development/verification.md) · [README](../../README.md)

## 아키텍처와 경계

실행 흐름은 [아키텍처 그림](../../README.md#아키텍처)을 기준으로 한다.

### 아키텍처 결정

- 백엔드는 단일 배포 FastAPI 애플리케이션이며 라우터(`app/routes/*.py`)가 공통 모듈(`app/*.py`)과 PostgreSQL(`psycopg`)을 직접 사용한다. API와 워커(`scripts/worker.py`)가 같은 코드·DB를 공유한다.
- 프론트엔드 FSD 구조와 선택 음성 런타임(`backend/voice/`)은 유지한다. Next.js는 `next.config.ts`의 `rewrites()`로 `/api/backend/*` 요청을 백엔드 `/api/v1/*`로 전달한다.

### 트랜잭션과 외부 호출

- 프로세스 간 요청 제한은 PostgreSQL 원자적 카운터로, Alan reset+질문은 전용 연결 advisory lock으로 조정한다(AI 연결 풀은 업무 풀과 분리하고 대기 한도 부여).
- 외부 AI 호출은 조회 트랜잭션 종료 후(`DatabaseSession.external_io()`) 실행하며 결과 저장 시 세션·권한을 재검증한다. 공통 감사·수정·멱등성·페이지네이션은 `app/http.py`에서 관리한다.
- 플로깅·다회용기 API는 서버 발급 QR 코드로 세션을 조회하고 축제·역할·멱등성·반납 중복을 검사한다(프론트는 TanStack Query로 서버 기록만 조회).

### 조회와 UI 공유

- 공개 축제·ESG·예약·내보내기 잡의 원본 쿼리는 공유하며 화면별 변환·갱신 주기·오류 대체는 소비자가 유지한다. 프론트는 쿠폰 폼·활동 안내·방문객 QR UI만 공유한다.

## 소스 구조

- 배치: 프론트 `frontend/src/{app,widgets,features,entities,shared}`(엔티티는 단일 파일, 기능은 다중 파일일 때만 폴더, 다국어 사전 포함, `next.config.ts` `rewrites()` 프록시), 백엔드 `backend/app/`(`main.py`, `config.py`, `db.py`, `coordination.py`, `security.py`, `tokens.py`, `ai.py`, `esg_export.py`, `domain.py`, `preprocessing.py`, `schemas.py`, `errors.py`, `http.py`, `deps.py`, `privacy.py`, `jobs.py`, `routes/*.py`), 스크립트 `backend/scripts/`(전용 워커 `worker.py`), 음성 `backend/voice/`.
- DB 무결성은 단방향 마이그레이션과 CHECK·트리거로 보강한다.
- 실행·배포 안내: [백엔드](../../README.md#백엔드) · [프론트엔드](../../README.md#프론트엔드) · [음성 런타임](../development/setup.md#음성-런타임-시작하기) · [배포 가이드](../operations/deploy.md#api와-워커)

## REST API 계약

요청과 응답 규칙은 [REST API 계약](../api/README.md)에서 확인한다. [계약 테스트](../../backend/tests/test_openapi_contract.py)로 메모리 내 `app.openapi()` 결정성과 기본 `/docs` 제공을 검증한다.

## 공급망 보안

- **공급망·정적 보안 자동화**: [Dependabot](../../.github/dependabot.yml)은 보안 업데이트 PR만 생성하고, [보안 워크플로](../../.github/workflows/security.yml)가 최소 권한으로 CodeQL(Python·JS/TS), Gitleaks 비밀 스캔, Trivy 파일시스템·Dockerfile 스캔을 실행한다.

## 남은 작업과 리스크

### 단계별 계획

1. 아래 리스크의 해결 방식·제공자를 확정한다.
2. [현재 제외 기능](../features/requirements.md#범위) 확대 시 요구사항·완료 기준을 먼저 정의한다.

| 항목 | 현재 제약·대기 이유 | 재개 조건·작업 |
| --- | --- | --- |
| PDF 한글 출력 | 표준 14폰트 한글 손실을 DOCX·`textLossWarning`으로 안내 | 한글 폰트 임베딩 보완 후 출력 검증 |
| 증빙 파일 | 저장소·악성코드 검사 제공자 미확정 | 제공자·범위 확정 후 요구사항·연동 설계 정의 |
