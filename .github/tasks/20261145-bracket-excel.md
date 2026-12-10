# 대회 대진표 엑셀 왕복 편집

Status: 구현 및 검증 중

## Context / Goal
대회 운영자가 현재 대진을 파일로 공유하고 경기마다 화면을 열지 않고 편집한다.

## Original Conditions / User Scenarios
어드민 대회 상세의 대진표에서 현재 양식을 내려받는다. 운영자는 경기 일정과 배정 또는 진출 연결을 수정하고 변경 목록을 확인한 뒤 적용한다.

## Test Scenarios / Acceptance Criteria
- [x] 실제 XLSX 직렬화·역직렬화 후 한국 시간과 확정 팀을 API 입력으로 변환한다.
- [x] 다른 대회 파일과 오래된 행은 저장 전에 거부한다.
- [ ] Alpha에서 다운로드, 미리보기, 반영, 새로고침 후 영속성을 확인한다.

## Parallel Work Breakdown / Owned files
단일 작업. v1 웹의 대진표 패널과 파일 변환기, 테스트, 의존성을 변경한다.

## Tech Debt Resolved / Security Notes
기존 일정·구장 수정과 선행 경기 연결 API의 권한 검사를 재사용한다. 엑셀 수식을 실행하지 않는다.

## Risks & Dependencies / Ambiguity Log
경기별 기존 API를 순서대로 사용하며 실패한 경우 저장 건수와 중단 위치를 표시한다. 조 순위 슬롯의 출처·순위 자체 변경과 빈 대진 생성은 별도 서버 계약이 필요하다.

## Progress Snapshot
현재 대진과 조 순위 연결을 내보내고, 직접 배정 경기의 팀·일정·구장 및 승자·패자 연결 변경을 미리보기로 반영한다.
