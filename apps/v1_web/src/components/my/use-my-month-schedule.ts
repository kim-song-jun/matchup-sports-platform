'use client';

import { useMemo } from 'react';
import { monthGridRange } from '@/components/teams/team-schedule-calendar.model';
import { useV1MySchedule } from '@/hooks/use-v1-api';

// ponytail: 보이는 달력 한 장에서 100건(서버 상한)까지. 넘는 사용자가 생기면 커서로 이어 읽는다.
const LIMIT = 100;

/**
 * The month card and the placeholder that holds its slot while its chunk loads must share this query key,
 * so the request starts before the card's code arrives and the card finds it already in flight.
 */
export function useMyMonthSchedule(selectedKey: string) {
  const range = useMemo(() => monthGridRange(selectedKey), [selectedKey]);
  return useV1MySchedule({ from: range.from, to: range.to, limit: LIMIT });
}
