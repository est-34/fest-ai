# FESTAI

## 소개

FESTAI는 지역 축제 방문객에게 프로그램을 안내하고, 운영자와 참여 업체가 현장 운영과 ESG 실적을 관리할 수 있는 웹 서비스입니다.

[시작하기](#시작하기) · [사용 방법](#사용-방법) · [테스트](#테스트) · [관련 문서](#관련-문서)

### 핵심 기능

방문객은 예약과 대기표 발급을, 운영자는 콘텐츠 검수와 실적 관리를, 참여 업체는 부스와 쿠폰 관리를 할 수 있습니다.

![FESTAI 핵심 기능](docs/features/assets/key-features.svg)

### 주요 화면

| 01. AI·음성 안내 | 02. 예약·모바일 대기표 | 03. ESG 참여·포인트 |
| :-: | :-: | :-: |
| <img src="docs/features/assets/VisitorWeb/01_ai-guide.png" alt="AI·음성 안내" width="240"> | <img src="docs/features/assets/VisitorWeb/02_reservation.png" alt="예약·모바일 대기표" width="240"> | <img src="docs/features/assets/VisitorWeb/03_esg.png" alt="ESG 참여·포인트" width="240"> |

[방문객·운영자·참여 업체 화면](docs/features/screens.md)

## 기술 스택

| 영역 | 구성 | 의존성 |
| --- | --- | --- |
| 백엔드 | Python · FastAPI · PostgreSQL · Psycopg · PyJWT | [pyproject.toml](backend/pyproject.toml) |
| 프론트엔드 | Next.js · React · TypeScript · TanStack Query · Tailwind CSS · shadcn | [package.json](frontend/package.json) |
| 음성 런타임 | CosyVoice 3 · PyTorch · SoundFile | [voice 선택 의존성](backend/pyproject.toml) |

### 아키텍처

백엔드는 7개 업무 모듈을 한 서비스로 실행합니다. [설계 문서](docs/architecture/01-architecture.md) · [구조도](docs/architecture/assets/architecture.svg)

## 시작하기

저장소 루트에서 `mise install`과 `mise run setup`을 순서대로 실행합니다. [작업 목록](mise.toml)은 `mise tasks`로 확인하고 기본 검사는 `mise run check`로 실행합니다. 검사에는 이름이 `_test`로 끝나는 전용 DB의 `DATABASE_URL`이 필요합니다.

### 사전 요구사항

Python 3.13.18, Docker Compose, Node.js 24.24.0과 pnpm 12.29.0을 준비합니다. [도구 버전](mise.toml)

### 설치 및 실행

#### 백엔드

첫 설치 시 저장소 루트에서 로컬 DB와 API를 시작합니다. `scripts.seed`는 데모 계정의 비밀번호를 초기화하므로 로컬 데모 DB에서만 실행합니다.

```sh
cd backend
cp -n .env.example .env
set -a && source .env && set +a
docker compose up -d --wait postgres
uv run --locked python -m scripts.migrate
uv run --locked python -m scripts.seed
cd ..
mise run dev
```

#### 워커

보고서와 개인정보 파기 작업을 처리하는 워커는 새 터미널에서 시작합니다. 루트에서 실행하면 `backend/.env`를 읽습니다.

```sh
mise run dev:worker
```

#### 프론트엔드

다른 터미널에서 저장소 루트로 이동한 뒤 웹 앱을 실행합니다. `BACKEND_URL`에는 `/api/v1`을 붙이지 않습니다. `NEXT_PUBLIC_` 접두사가 없는 값은 서버에서만 사용합니다.

```sh
cp -n frontend/.env.example frontend/.env.local
mise run dev:web
```

[방문객 화면](http://localhost:3000/visitor)과 [API 준비 상태](http://localhost:8000/health/ready)를 확인합니다.

## 사용 방법

방문객 화면에서 프로그램을 선택하고 예약하거나 대기표를 발급받습니다. 운영자와 참여 업체는 [데모 계정](docs/development/setup.md#데모-계정과-시드)으로 각각 `/admin`과 `/merchant`에 로그인합니다. [외부 서비스와 음성 설정](docs/development/setup.md#외부-서비스-연결)

## 테스트

백엔드는 `DATABASE_URL`을 별도 로컬 테스트 DB로 설정한 뒤 검사합니다. DB 연결 실패로 건너뛴 검사는 통과로 보지 않습니다.

```sh
mise run test
```

[전체 검사](docs/development/testing.md) · [음성 합성 검사](docs/development/setup.md#음성-런타임-테스트)

## 관련 문서

<!-- doc-standard:start — check_docs.py --sync로 동기화한다. 이 구간은 직접 고치지 않는다. -->
[프로젝트 문서 목차](docs/README.md)에서 설계, 개발과 검증, 기능, API, 설계 결정, 운영 자료를 찾을 수 있다.
<!-- doc-standard:end -->

[작업 지침](AGENTS.md) · [API 접속](docs/api/README.md#api-접속) · [배포](docs/operations/01-deploy.md) · [팀 구성](docs/README.md#팀-구성)
