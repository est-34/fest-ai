# 데모 데이터와 선택 기능 — FESTAI

명령은 데모 데이터 작업 시 `backend/`에서, 다국어 사전 작업 시 `frontend/`에서 실행합니다.

## 데모 계정과 시드

로컬·데모 전용(운영 환경 실행 금지, 재실행 시 비밀번호 초기화). 공통 비밀번호: `ChangeMe123!`

| 역할 | 최고 관리자 | 축제 담당자 | 검토 담당자 | 현장 운영자 | 참여 상인 |
| --- | --- | --- | --- | --- | --- |
| 이메일 | `admin@example.com` | `manager@example.com` | `reviewer@example.com` | `operator@example.com` | `merchant@example.com` |

`scripts.seed`는 조직·계정 5명·`EST34-2026` 축제·구역·시설·프로그램·설문·티켓·ESG 실적·업체·쿠폰·혼잡·리워드·문서를 멱등 생성합니다. 추가 데모 데이터:

```bash
uv run --locked python -m scripts.jeju_esg_2026                        # 드라이런(--apply로 커밋)
psql "$DATABASE_URL" -f scripts/est34_2026_demo_enrichment.sql   # EST34-2026 운영 보강
psql "$DATABASE_URL" -f scripts/allen_demo_data.sql              # ALLEN-DEMO-2026 샌드박스
```

## 다국어 사전 재생성

원본 `src/shared/lib/i18n/dictionaries/ko.ts` 수정 후 `GOOGLE_TRANSLATE_API_KEY=... pnpm run i18n`으로 `en/zh/ja`를 생성합니다(생성물 직접 수정 금지, `pnpm test`가 해시 검증, `/visitor`만 다국어 지원·`/admin`과 `/merchant`는 한국어 고정).

## 외부 서비스 연결

- Kakao 지도: 개발 도메인 등록 필요(키 없으면 좌표 목록 표시).
- 번역 API: 키 없으면 생성된 UI 사전만 사용(운영자 콘텐츠는 원문 표시).
- LiveAvatar: 테스트 시 `LIVEAVATAR_SANDBOX=true`.
- 음성 합성: 원격 합성 실패 시 브라우저 내장 음성으로 자동 대체.

## 음성 런타임 시작하기

Python·PyTorch·GPU, [CosyVoice](https://github.com/FunAudioLLM/CosyVoice#install) 저장소·`Fun-CosyVoice3-0.5B` 가중치·참조 WAV 필요(저장소 미포함, `COSYVOICE_PROMPT_WAV` 생략 시 `asset/zero_shot_prompt.wav` 사용).

```bash
# PowerShell: $env:COSYVOICE_REPO_PATH="C:\models\CosyVoice" 등
export COSYVOICE_REPO_PATH=/path/to/CosyVoice
export COSYVOICE_MODEL_PATH=/path/to/Fun-CosyVoice3-0.5B
export COSYVOICE_PROMPT_WAV=/path/to/CosyVoice/asset/zero_shot_prompt.wav
# backend/voice/에서 실행
uv run --project .. --locked --extra voice python -m uvicorn server:app --host 127.0.0.1 --port 8100
```

## 음성 런타임 사용 방법

`frontend/.env.local`에 아래 값을 설정하고 Next.js를 재시작하면 `/api/voice/synthesize` 프록시가 런타임([server.py](../../backend/voice/server.py), [Scalar](http://127.0.0.1:8100/docs))을 호출합니다.

```dotenv
NEXT_PUBLIC_VOICE_MODE=remote
VOICE_RUNTIME_URL=http://127.0.0.1:8100
```

## 음성 런타임 테스트

`curl http://127.0.0.1:8100/health`(PowerShell: `curl.exe`)로 `ready: true`(모델 로드)를 확인하고, Scalar의 `POST /v1/speech/synthesize`로 실제 음성 합성을 검증합니다.
