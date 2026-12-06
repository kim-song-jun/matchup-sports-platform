---
"v1_api": minor
"v1_web": minor
---

Wave 15: 팀 미확정 빈 슬롯 사전 생성 · 완전 커스텀 대진표(2~128강·1~4회전·스테이지 순위/패자 리그) · 홈/원정 원클릭 전환

- **백엔드·DB(`v1_api`, Prisma)**:
  - `V1TournamentGroupPhase.round128` Enum·마이그레이션 추가 및 `V1_FLEXIBLE_BRACKETS_ENABLED` 기본 활성화(`deploy/docker-compose.prod.yml` 포함).
  - 자유 `2~128`강 토너먼트 및 `2~22`팀 `1~4`회전 리그(`schemaVersion: 2`, `lowerBracket`, `knockout` 최소 2팀) 지원.
  - `StagePlan` 확장: `knockoutStopAt`(중도 종료 후 결선·순위 결정 리그 분기), `directEntry`(상위 단계 시드 직행), `POST /admin/tournaments/:id/stages/pools/:poolKey/fixtures`(동점·추가 경기), `removedFixtures` 완료 판정 수정.
  - 임의 `WINNER`/`LOSER` DAG 진출 연결(`updateBracketSources` 순환 검증 기반) 및 원클릭 `POST /admin/fixtures/:fixtureId/swap-sides`, `assignSlot` 원자적 `ENTRY`/`BYE` 슬롯 스왑(`swapSlotId`) 구현.
  - 정규 리그(`league-matches`): `schedule` 생략 사전 생성, `1~4`회전, `fixtureCount`, 부분 `registrationIds` 배정, 수동 `null` TBD·시간 미정 생성, `POST :leagueId/fixtures/reset`, `POST :leagueId/fixtures/:teamMatchId/swap-sides` 구현 및 미정 대진 공개 게이트 보강.
- **프론트엔드(`v1_web`)**:
  - `128강`·`2~128`팀 `FlexibleBracketWizard`, `2~22`팀 `BracketTemplateDialog`, 빈 6강 미리보기, `multi-finals-wizard` 자동 조 분할, 시나리오 프리셋 4종·`knockoutStopAt`·`directEntry`·추가 경기 패널 및 상시 `단계별 대진 생성` 버튼 제공.
  - 캔버스·목록·정규 리그 전반에 원클릭 **홈 ↔ 원정 바꾸기**·`비우기`·원자적 슬롯 스왑·`staged` 1단계 직접 배치 해금·임의 승/패 DAG 연결·커스텀 라운드명 및 `startAt: null`(`일정 미정`) 보드/미리보기 안전 처리 적용.
