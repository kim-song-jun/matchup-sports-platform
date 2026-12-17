# 정규리그 대진 운영 P0·P1

## Context
main d7b558f05의 운영 편의 격차를 dev a74765829 기준으로 보완한다.

## Goal
대진 초기화, 팀 교환, 결과 무효와 재편성을 일정·목록에서 일관되게 처리한다.

## Original Conditions (must all be satisfied)
- [x] 전체 초기화 영향 안내, 두 경기 조합 교환, 결과 무효 후 편집 복구, 목록 무효 진입
- [x] 홈·원정 전환, 모바일 템플릿 자리 교환, 시간 미정 필터, 관리 메뉴 통합, PC·모바일 공용 조작

## User Scenarios
운영자가 두 경기의 시간을 유지하고 대진을 교환한다. 잘못된 결과를 무효 처리한 후 새 예정 경기를 다시 편성한다.

## Test Scenarios
빈 자리·확정 팀 교환, 진행 중 거절, VOID 이력 보존, 중복 복구 차단, 시간 필터와 무효 모달을 검증한다. 프론트 단위 테스트는 실제 훅의 경로와 양쪽 캐시 갱신을 확인한다.

## Parallel Work Breakdown
단일 작업으로 v1_api 리그·결과 처리, v1_web 관리자 일정·훅 및 계약 문서를 변경한다. 운영 승격과 P2는 제외한다.

## Acceptance Criteria
- [x] 두 경기 ID 및 일정 유지, 기존 무효 이력 보호, 새 경기 편집 경로 제공
- [ ] Alpha 390·768·1440에서 실제 관리자 계정으로 검증

## Tech Debt Resolved
제외 대상 팀의 공식 결과 확인에서 삭제한 원본 경기를 제외한다.

## Security Notes
관리자 쓰기 권한 및 결과 확정 권한을 분리하고 기존 감사 기록과 잠금을 적용한다.

## Risks & Dependencies
main에는 dev의 리그 변경 훅, 홈·원정 전환, 초기화, 무효 복구 기반이 빠져 있다. 단독 cherry-pick 전 해당 기능 이식과 별도 검증이 필요하다.

## Ambiguity Log
결과 이력 보존을 위해 무효 처리 후 새 경기 ID로 교체한다.

## Progress Snapshot
dev 대상 단일 PR. Alpha 확인과 운영 승격은 별도 단계다.
