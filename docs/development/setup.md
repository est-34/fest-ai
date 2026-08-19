# 데모 데이터와 선택 기능 — FESTAI

명령은 데모 데이터 작업 시 `backend/`에서, 다국어 사전 작업 시 `frontend/`에서 실행합니다.

## 데모 계정과 시드

로컬·데모 전용(운영 환경 실행 금지, 재실행 시 비밀번호 초기화). 공통 비밀번호: `ChangeMe123!`

| 역할 | 최고 관리자 | 축제 담당자 | 검토 담당자 | 현장 운영자 | 참여 상인 |
| --- | --- | --- | --- | --- | --- |
| 이메일 | `admin@example.com` | `manager@example.com` | `reviewer@example.com` | `operator@example.com` | `merchant@example.com` |

`scripts.seed`는 `ENVIRONMENT=development`에서만 실행됩니다. 조직·계정 5명·`EST34-2026` 축제·구역·시설·프로그램·설문·티켓·ESG 실적·업체·쿠폰·혼잡·리워드·문서를 멱등 생성합니다. 추가 데모 데이터:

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
- 음성 안내는 브라우저의 Web Speech API를 사용합니다. 지원 언어와 목소리는 기기에 따라 달라집니다.
