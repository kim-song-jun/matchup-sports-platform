-- 일정 공개 범위에 "비공개(PRIVATE)" 추가 — 팀장·매니저만 보는 일정.
-- 기존 값(TEAM·MEMBERS·PUBLIC)과 행은 그대로라 되돌릴 일이 없는 확장(expand-only)이다.
ALTER TYPE "V1ScheduleVisibility" ADD VALUE IF NOT EXISTS 'PRIVATE';
