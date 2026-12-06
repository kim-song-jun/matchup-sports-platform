---
"v1_api": patch
"v1_web": minor
---

Wave 16: 어드민 전반 사용성(UX) · 백엔드/프론트엔드 성능 대폭 개선

- **백엔드 성능 · API 일관성 (`v1_api`, 스키마 변경 없음)**:
  - `persistCanonicalGameAggregate` (`createManyAndReturn` 일괄 삽입), `loadCanonicalStandingsSource` (정렬 일괄 `FOR UPDATE`), 배치 슬롯 배정/해제 시 `deferStandings`로 순위 재계산 1회 통합.
  - `resolveTournamentFixtureBypassIds` 요청당 1회 권한 조회, `assertCanonicalRecordsReady` `findFirst` 단축 조회, `admin.service` `overview()` 13→4 `groupBy` 및 `listUsers()` 중복 `count` 제거·`v1AuthIdentity.groupBy` 통합, `admin-ops` 감사 로그 `createMany`, `game-roster-sync` 일괄 조회.
  - 스테이지·템플릿·대회·정규 리그 상세 독립 읽기 `Promise.all` 병렬화, `league-fixture-creation` 설정 버전 조회 호이스팅, `swapGroupFixtureTeams` 구조화 에러 코드(`GROUP_TEAM_SWAP_*` / `FIXTURE_ALREADY_STARTED`) 반환.
- **프론트엔드 성능 · 사용성 (`v1_web`)**:
  - **대진표 캔버스**: 렌더 중 `setInitialTrayOpen` 호출 제거, `BracketCanvasNode` `React.memo`·O(1) lookup, 비패시브 `wheel` 줌 및 `+`/`-`/`0` 키보드 단축키, `useV1AssignTournamentSlot` 낙관적 업데이트·롤백 + 대상별 중복 요청 잠금, 무거운 위자드/모달 `next/dynamic` 지연 로드.
  - **운영 보드 · 실시간 콘솔**: `useV1GameOperationsConsole` 반환 `useMemo` + 휴식 1초 타이머 `RestTimerCountdown` 리프 분리 + `Ctrl/Cmd+Z` 되돌리기 단축키, `BoardCard`·타임라인 컬럼 `React.memo` + `TimelineNowLine` 분리 + `didAutoScrollRef` 스크롤 튐 방지, 폴링 `refetchIntervalInBackground: false` 적용.
  - **데이터 표 · 대시보드 · 접수/통계**: `AdminDataTable` 8행 초과 시 sticky `<thead>` 실제 고정, 회원·팀 상태 수정 시 페이지네이션 유지, 대시보드 통합 새로고침, 일괄 입금 확인 5건 병렬 처리·`useDeferredValue` 검색·캐시 무효화 범위 축소·골키퍼 N+1 온디맨드 전환.
