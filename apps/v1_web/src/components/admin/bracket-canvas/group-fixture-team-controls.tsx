'use client';

import { buildSideLabelContext, fixtureSideLabel } from '@/lib/bracket-canvas-layout';
import type { V1AdminBracketFixture, V1AdminBracketGroup, V1AdminBracketSlot } from '@/types/api';
import { GroupFixtureTeamSwap } from './group-fixture-team-swap';

/** All tournament group fixtures share this entry, including stage-managed league pools. */
export function GroupFixtureTeamControls({ tournamentId, fixture, groups, fixtures, slots, canWrite, showToast, onSwapped, onPendingChange, disabled }: {
  tournamentId: string;
  fixture: V1AdminBracketFixture;
  groups: readonly V1AdminBracketGroup[];
  fixtures: readonly V1AdminBracketFixture[];
  slots: readonly V1AdminBracketSlot[];
  canWrite: boolean;
  showToast: (message: string, variant: 'success' | 'error') => void;
  onSwapped?: () => void;
  onPendingChange?: (pending: boolean) => void;
  disabled?: boolean;
}) {
  if (!canWrite || !groups.some(group => group.id === fixture.groupId && group.phase === 'group')) return null;
  const context = buildSideLabelContext([...groups], [...fixtures], [...slots]);
  return <GroupFixtureTeamSwap tournamentId={tournamentId} fixtureId={fixture.id}
    groups={groups} fixtures={fixtures} disabled={disabled} showToast={showToast} onSwapped={onSwapped} onPendingChange={onPendingChange}
    teamNames={row => `${fixtureSideLabel(row, 'HOME', context)} vs ${fixtureSideLabel(row, 'AWAY', context)}`} />;
}
