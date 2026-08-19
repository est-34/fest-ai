# 역할별 화면과 사용 방법 — FESTAI

## 방문객 · AI 안내와 축제 참여

| 01. AI·음성 안내 | 02. 예약·모바일 대기표 | 03. ESG 참여·포인트 |
| :-: | :-: | :-: |
| <img src="assets/VisitorWeb/01_ai-guide.png" alt="AI·음성 안내" width="240"> | <img src="assets/VisitorWeb/02_reservation.png" alt="예약·모바일 대기표" width="240"> | <img src="assets/VisitorWeb/03_esg.png" alt="ESG 참여·포인트" width="240"> |

## 운영자 · 01. 운영 대시보드

![운영 위험 브리핑과 현장 현황을 보여주는 운영 대시보드](assets/AdminConsole/01_dashboard.png)

<details>
<summary>운영자 · 02. ESG 성과관리</summary>

![환경·사회·거버넌스 실적과 승인 상태를 보여주는 ESG 성과관리](assets/AdminConsole/02_esg.png)

</details>

<details>
<summary>참여업체 · 01. 부스·메뉴·쿠폰 관리</summary>

![업체 정보와 메뉴·쿠폰을 관리하는 참여업체 콘솔](assets/Merchant/01_merchant-console.png)

</details>

## 역할별 메뉴

| 대상 | 경로([src/app](../../frontend/src/app)) | 주요 기능 |
| --- | --- | --- |
| 공통 / 방문객 | `/`, `/visitor` | 랜딩, AI·음성 안내, 예약·대기표, 쿠폰·리워드·설문 |
| 운영자 | `/admin` | 콘텐츠 검수, 현장 운영, 참여업체 심사, ESG·감사 로그 |
| 참여업체 | `/merchant`, `/merchant-invite` | 부스·메뉴·쿠폰 관리, 초대 가입 |

플로깅·다회용기 기록과 포인트는 방문객 화면의 서버 발급 QR을 운영자가 스캔해 서버에 저장합니다(기존 브라우저 데모 기록은 자동 이관·적립 안 함). 보고서 출력 제약은 [남은 작업](../architecture/overview.md#남은-작업과-리스크)을 참고합니다.
