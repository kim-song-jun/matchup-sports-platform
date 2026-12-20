'use client';

import { useContext, useId } from 'react';
import { AdminButton } from '@/components/admin';
import { FixtureAssignmentContext } from './fixture-assignment-context';
import { useFixtureScheduleTimes, type ScheduleTimeSurface } from '@/hooks/use-fixture-schedule-times';
import { assignmentTimes } from '@/lib/fixture-assignment';
import { formatKstDateShort, formatKstTime } from '@/lib/date-utils';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1AdminBracketFixture } from '@/types/api';

type Props = { tournamentId: string; fixtures: readonly Pick<V1AdminBracketFixture, 'scheduledAt'>[]; surface?: ScheduleTimeSurface; allowUnset?: boolean; value: string; onChange: (value: string) => void; disabled: boolean };
export function FixtureTimePicker(props: Props) {
  const enabled = useContext(FixtureAssignmentContext);
  return enabled ? <RegisteredFixtureTimePicker {...props} /> : null;
}
export function RegisteredFixtureTimePicker({ tournamentId, fixtures, value, onChange, disabled, surface = 'tournaments', allowUnset = true }: Props) {
  const id = useId();
  const query = useFixtureScheduleTimes(tournamentId, surface);
  const current = value ? kstDatetimeLocalToIso(value) : null;
  const choices = assignmentTimes(fixtures, query.data?.items ?? []);
  if (current && !choices.includes(current)) choices.push(current);
  return <div className="flex flex-col gap-1">
    <label htmlFor={id} className="tm-text-label">시각 고르기</label>
    <select id={id} className="tm-input" value={current ?? ''} disabled={disabled || query.isPending || query.isError}
      onChange={event => onChange(isoToKstDatetimeLocal(event.target.value || null))}>
      <option value="" disabled={!allowUnset}>{allowUnset ? '시간 미정' : '등록된 시간을 선택해 주세요'}</option>
      {choices.sort().map(time => <option key={time} value={time}>{formatKstDateShort(time)} {formatKstTime(time)}</option>)}
    </select>
    {query.isError ? <div role="alert" className="tm-text-caption text-[var(--red700)]">{extractOperatorErrorMessage(query.error, '시간 목록을 불러오지 못했어요.')} <AdminButton type="button" variant="ghost" size="sm" onClick={() => void query.refetch()}>다시 불러오기</AdminButton></div> : null}
  </div>;
}
