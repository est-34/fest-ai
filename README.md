# FESTAI

## 소개

FESTAI는 지역 축제 방문객에게 프로그램을 안내하고, 운영자와 참여 업체가 현장 운영과 ESG 실적을 관리할 수 있는 웹 서비스입니다.

[시작하기](#시작하기) · [사용 방법](#사용-방법) · [테스트](#테스트) · [관련 문서](#관련-문서)

### 핵심 기능

- 방문객은 QR로 다국어 안내를 열고 프로그램을 예약하거나 모바일 대기표를 받습니다.
- 운영자는 콘텐츠를 검수하고 혼잡과 민원에 대응하며 ESG 실적과 증빙을 보고서로 내보냅니다.
- 참여 업체는 부스와 메뉴를 관리하고 쿠폰을 발행하거나 사용 처리합니다.

[상세 요구사항](docs/features/requirements.md)

### 주요 화면

| 01. AI·음성 안내 | 02. 예약·모바일 대기표 | 03. ESG 참여·포인트 |
| :-: | :-: | :-: |
| <img src="docs/features/assets/VisitorWeb/01_ai-guide.png" alt="AI·음성 안내" width="240"> | <img src="docs/features/assets/VisitorWeb/02_reservation.png" alt="예약·모바일 대기표" width="240"> | <img src="docs/features/assets/VisitorWeb/03_esg.png" alt="ESG 참여·포인트" width="240"> |

[방문객·운영자·참여 업체 화면](docs/features/screens.md)

## 기술 스택

| 영역 | 구성 | 의존성 |
| --- | --- | --- |
| REST API · 워커 | Next.js Route Handlers · Node.js 모듈러 모놀리스 · PostgreSQL · pg · jose · Zod | [package.json](frontend/package.json) |
| DB 관리 · 통합 테스트 | Python · Psycopg · pytest | [pyproject.toml](backend/pyproject.toml) |
| 프론트엔드 | Next.js · React · TypeScript · TanStack Query · Tailwind CSS · shadcn | [package.json](frontend/package.json) |
| 음성 안내 | Web Speech API | 브라우저 내장 음성 합성 |

### 아키텍처

Next.js가 화면과 REST API를 제공하고 보고서 생성과 개인정보 파기를 담당하는 워커가 API와 같은 PostgreSQL을 사용합니다. [기술 구조](docs/architecture/overview.md)

## 시작하기

저장소 루트에서 `mise install`과 `mise run setup`을 순서대로 실행합니다. [작업 목록](mise.toml)은 `mise tasks`로 확인하고 기본 검사는 `mise run check`로 실행합니다. 검사에는 이름이 `_test`로 끝나는 전용 DB의 `DATABASE_URL`이 필요합니다.

### 사전 요구사항

Python 3.13.18, Docker Compose, Node.js 24.24.0과 pnpm 12.29.0을 준비합니다. [도구 버전](mise.toml)

### 설치 및 실행

#### 백엔드

첫 설치 시 저장소 루트에서 로컬 PostgreSQL을 준비합니다. `scripts.seed`는 데모 계정의 비밀번호를 초기화하므로 로컬 데모 DB에서만 실행합니다.

```sh
cd backend
cp -n .env.example .env
set -a && source .env && set +a
docker compose up -d --wait postgres
uv run --locked python -m scripts.migrate
uv run --locked python -m scripts.seed
cd ..
```

#### 프론트엔드

저장소 루트에서 Next.js 화면과 API를 함께 실행합니다. API와 워커 모두 `frontend/.env.local`의 `DATABASE_URL`을 사용합니다. 기존 환경에서 전환한다면 [배포 가이드](docs/operations/deploy.md#api와-워커)에 따라 서버 전용 설정을 옮깁니다.

```sh
cp -n frontend/.env.example frontend/.env.local
mise run dev
```

[방문객 화면](http://localhost:3000/visitor) · [API 준비 상태](http://localhost:3000/health/ready) · [API 문서](http://localhost:3000/docs)

#### 워커

새 터미널에서 저장소 루트로 이동한 뒤 보고서 생성과 개인정보 파기를 처리하는 Node.js 워커를 실행합니다. 워커는 `frontend/.env.local`을 읽습니다.

```sh
mise run dev:worker
```

## 사용 방법

방문객 화면에서 프로그램을 선택하고 예약하거나 대기표를 발급받습니다. 운영자와 참여 업체는 [데모 계정](docs/development/setup.md#데모-계정과-시드)으로 각각 `/admin`과 `/merchant`에 로그인합니다. [외부 서비스와 음성 설정](docs/development/setup.md#외부-서비스-연결)

## 테스트

백엔드는 `DATABASE_URL`을 별도 로컬 테스트 DB로 설정한 뒤 검사합니다. DB 연결 실패로 건너뛴 검사는 통과로 보지 않습니다.

```sh
mise run test
```

[전체 검사](docs/development/testing.md)

## 관련 문서

<!-- doc-standard:start — check_docs.py --sync로 동기화한다. 이 구간은 직접 고치지 않는다. -->
[프로젝트 문서 목차](docs/README.md)에서 설계, 개발과 검증, 기능, API, 설계 결정, 운영 자료를 찾을 수 있다.
<!-- doc-standard:end -->

[작업 지침](AGENTS.md) · [API 접속](docs/api/README.md#api-접속) · [배포](docs/operations/deploy.md) · [팀 구성](docs/README.md#팀-구성)
