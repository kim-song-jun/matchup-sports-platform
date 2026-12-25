'use client';

import { Check } from 'lucide-react';
import { AdminStatusChipMenu, AdminStatusPill } from '@/components/admin';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import type { V1TournamentStatus } from '@/types/api';
import { tournamentStatusLabel } from '@/lib/v1-status-labels';
import { TOURNAMENT_STAGES, stageIndex } from './tournament-status-model';

/** 진행 단계 막대 — 상태 칩 메뉴와 설정 패널이 머리에 같이 쓴다. */
export function StageProgress({ status }: { status: V1TournamentStatus }) {
  const current = stageIndex(status);
  return (
    <div>
      <p className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
        지금: {tournamentStatusLabel(status)}
      </p>
      {current === null ? null : (
        <ol aria-label="진행 단계" className="mt-2 grid grid-cols-5 gap-1">
          {TOURNAMENT_STAGES.map((stage, index) => (
            <li key={stage} aria-current={index === current ? 'step' : undefined}>
              <span
                aria-hidden="true"
                className={`block h-1 rounded-full ${index <= current ? 'bg-blue-500' : 'bg-[var(--border-strong)]'}`}
              />
              <span
                className={[
                  'mt-1 block text-center text-[length:var(--font-size-micro)]',
                  index === current ? 'font-bold text-[var(--text-strong)]' : 'text-[var(--text-body)]',
                ].join(' ')}
              >
                {index < current ? <Check size={10} aria-hidden="true" className="mr-0.5 inline align-[-1px]" /> : null}
                {tournamentStatusLabel(stage)}
                {index < current ? <span className="sr-only"> (지난 단계)</span> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function tournamentVisibilityLabel(status: V1TournamentStatus, isPublic: boolean): string | null {
  return status === 'cancelled' ? null : isPublic ? '공개' : '비공개';
}

/**
 * 머리의 상태 칩 — 768px 이상은 누르면 진행 막대·상태 바꾸기·대회 공개 스위치가 열리고, 폰은 상태와 공개 여부를 글자로만 보인다.
 * `items` 는 설정 패널과 같은 배열(`buildTournamentActionItems`)에서 나온 칩 몫이다.
 */
export function TournamentStatusMenu({ status, isPublic, items }: { status: V1TournamentStatus; isPublic: boolean; items: readonly ActionSheetAction[] }) {
  const statusLabel = tournamentStatusLabel(status);
  return (
    <AdminStatusChipMenu
      label="대회 상태"
      pill={<AdminStatusPill status={status} label={statusLabel} hideIconOnPhone />}
      statusLabel={statusLabel}
      visibilityLabel={tournamentVisibilityLabel(status, isPublic)}
      items={items}
      header={<StageProgress status={status} />}
    />
  );
}
