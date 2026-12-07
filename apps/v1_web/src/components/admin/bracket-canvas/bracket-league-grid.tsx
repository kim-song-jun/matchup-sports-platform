'use client';

import { Fragment, useMemo } from 'react';
import { buildLeagueGrid } from '@/lib/bracket-league-grid-model';
import { buildSideLabelContext, fixtureSideLabel, type SideKey } from '@/lib/bracket-canvas-layout';
import type { V1AdminBracketFixture, V1AdminBracketGroup, V1AdminBracketSlot } from '@/types/api';
import { fixtureTitle } from './bracket-canvas';
import { BracketCanvasNode } from './bracket-canvas-node';

const ROW_LABEL_WIDTH = 72;
// 어드민 1440 에서 순위표 열(320)을 빼고도 조 2개가 가로 스크롤 없이 들어가는 최소 폭. 조가 3개 이상이면 컨테이너 안에서만 스크롤한다.
const COLUMN_MIN_WIDTH = 190;

export type BracketLeagueGridProps = {
  groups: V1AdminBracketGroup[];
  fixtures: V1AdminBracketFixture[];
  slots: V1AdminBracketSlot[];
  selectedFixtureId: string | null;
  filterMatchIds?: ReadonlySet<string>;
  pendingRegistrationId: string | null;
  canWrite: boolean;
  onSelectFixture: (fixtureId: string) => void;
  onAssignSlot: (slotId: string, registrationId: string) => void;
  onAssignDirect: (fixtureId: string, side: SideKey, registrationId: string) => void;
};

export function BracketLeagueGrid({
  groups, fixtures, slots, selectedFixtureId, filterMatchIds, pendingRegistrationId, canWrite, onSelectFixture, onAssignSlot, onAssignDirect,
}: BracketLeagueGridProps) {
  const grid = useMemo(() => buildLeagueGrid({ groups, fixtures }), [groups, fixtures]);
  const labelContext = useMemo(() => buildSideLabelContext(groups, fixtures, slots), [groups, fixtures, slots]);
  const slotsById = useMemo(() => new Map(slots.map((slot) => [slot.id, slot])), [slots]);
  const singleGroup = grid.columns.length === 1;

  return (
    <div
      role="region"
      aria-label="대진 그림"
      data-league-grid=""
      data-layout={singleGroup ? 'single-group-grid' : 'multi-group'}
      className="overflow-x-auto"
      style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-container)', background: 'var(--card-surface-muted)' }}
    >
      {grid.legacyChunking ? (
        <p className="tm-text-caption px-4 pt-3" style={{ color: 'var(--text-muted)' }}>
          라운드 정보가 없는 경기는 경기 번호 순서로 나눴어요.
        </p>
      ) : null}
      <div
        className="grid gap-3 p-4"
        style={
          singleGroup
            ? { gridTemplateColumns: `${ROW_LABEL_WIDTH}px minmax(0, 1fr)` }
            : { gridTemplateColumns: `${ROW_LABEL_WIDTH}px repeat(${grid.columns.length}, minmax(${COLUMN_MIN_WIDTH}px, 1fr))` }
        }
      >
        <div aria-hidden="true" />
        {grid.columns.map((column) => (
          <h3 key={column.key} className="tm-text-caption-strong truncate">{column.label}</h3>
        ))}
        {grid.rows.length === 0 ? (
          <p
            className="tm-text-caption px-3 py-6 text-center"
            style={{ gridColumn: '1 / -1', color: 'var(--text-muted)', border: '1px dashed var(--border)', borderRadius: 'var(--radius-container)' }}
          >
            아직 경기가 없어요. 템플릿으로 시작하거나 경기를 추가해 주세요.
          </p>
        ) : null}
        {grid.rows.map((row, rowIndex) => (
          <Fragment key={row.key}>
            <div className={singleGroup && rowIndex > 0 ? 'border-t border-[var(--border)] pt-4' : 'pt-2'}>
              <h4 className="tm-text-caption-strong">{row.label}</h4>
              {singleGroup && grid.columns[0] && (row.cells[grid.columns[0].key]?.length ?? 0) > 0 ? (
                <p className="mt-1 tm-text-micro text-[var(--text-muted)] tabular-nums">
                  {row.cells[grid.columns[0].key]?.length ?? 0}경기
                </p>
              ) : null}
            </div>
            {grid.columns.map((column) => {
              const cell = row.cells[column.key] ?? [];
              const cellLayout = singleGroup
                ? `grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 ${rowIndex > 0 ? 'border-t border-[var(--border)] pt-4' : ''}`
                : 'flex min-w-0 flex-col gap-3';
              return (
                <div key={column.key} role="group" aria-label={`${row.label} ${column.label}`} className={cellLayout}>
                  {cell.length === 0 ? (
                    <p
                      className="tm-text-caption px-3 py-3 text-center"
                      style={{ color: 'var(--text-muted)', border: '1px dashed var(--border)', borderRadius: 'var(--radius-container)' }}
                    >
                      경기 없음
                    </p>
                  ) : (
                    cell.map((fixture) => (
                      <BracketCanvasNode
                        key={fixture.id}
                        fixture={fixture}
                        title={fixture.displayTitle || `${fixture.fixtureNumber}번 경기`}
                        fullTitle={fixtureTitle(fixture, groups)}
                        sideLabels={{ HOME: fixtureSideLabel(fixture, 'HOME', labelContext), AWAY: fixtureSideLabel(fixture, 'AWAY', labelContext) }}
                        slots={{
                          HOME: fixture.homeSlotId === null ? null : (slotsById.get(fixture.homeSlotId) ?? null),
                          AWAY: fixture.awaySlotId === null ? null : (slotsById.get(fixture.awaySlotId) ?? null),
                        }}
                        selected={fixture.id === selectedFixtureId}
                        filterMatch={filterMatchIds?.has(fixture.id)}
                        canWrite={canWrite}
                        pendingRegistrationId={pendingRegistrationId}
                        onSelect={onSelectFixture}
                        onAssign={onAssignSlot}
                        onAssignDirect={onAssignDirect}
                      />
                    ))
                  )}
                </div>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
