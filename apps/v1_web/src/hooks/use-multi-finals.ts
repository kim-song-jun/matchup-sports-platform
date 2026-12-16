'use client';

import { useV1DataSource } from '@/components/providers/v1-data-source';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type MultiFinalRule = { groupId: string; rank: number };
export type MultiFinalPolicy = 'rank_order' | 'cross_group_top3';
/** The team the operator chose for a tied group rank; saved with the roster so a cross placement can be rebuilt around it. */
export type MultiFinalTiePick = { groupId: string; rank: number; registrationId: string };
export type MultiFinalDefinition = { id?: string; capacity?: number; assignmentPolicy?: MultiFinalPolicy; name: string; thirdPlace: boolean; rules: MultiFinalRule[]; registrationIds?: string[] | null };
export type MultiFinalGroup = { id: string; name: string; capacity: number; legs: 1 | 2; registrationIds?: Array<string | null> };
export type MultiFinalGroupStanding = {
  groupId: string; name: string; complete: boolean;
  rows: Array<{ registrationId: string; teamName: string; position: number | null; points: number;
    wins: number; draws: number; losses: number; goalsFor: number; goalsAgainst: number; tiedRegistrationIds: string[] }>;
};
export type MultiFinalView = {
  revision: number; groups: MultiFinalGroup[]; generated: boolean; fixtureCount?: number; preliminaryFixtureCount?: number;
  groupStandings?: MultiFinalGroupStanding[];
  registrations: Array<{ id: string; team: { id: string; name: string } }>;
  finals: Array<MultiFinalDefinition & { id: string; colorIndex: number; suggestedRegistrationIds: string[]; manual: boolean; standingsChanged: boolean; crossGroupTopThreeAvailable?: boolean; tiePicks: MultiFinalTiePick[]; unresolved: Array<MultiFinalRule & { state: string; tiedRegistrationIds: string[] }> }>;
};
export type MultiFinalPreview = { plan?: {
  groups: Array<{ key: string; name: string; bracketTrack?: string }>;
  slots: Array<{ key: string; groupKey: string | null; position: number }>;
  fixtures: Array<{ key: string; groupKey: string; fixtureNumber: number; homeSlotKey: string | null; awaySlotKey: string | null }>;
  edges: Array<{ sourceFixtureKey: string; targetFixtureKey: string; targetSide: string; outcome: string }>;
}; revision: number; previewHash: string; counts: { fixtures: number; byes: number; tournaments: number }; finals: MultiFinalDefinition[] };
export function useMultiFinals(id: string, enabled: boolean) {
  const { v1Get, v1Post, v1Put } = useV1DataSource();
  const client = useQueryClient(); const path = `/admin/tournaments/${encodeURIComponent(id)}/bracket/multi-finals`;
  const refresh = () => client.invalidateQueries({ predicate: query => query.queryKey.some(key => key === id) });
  const view = useQuery({ queryKey: ['multi-finals', id], queryFn: () => v1Get<MultiFinalView>(path), enabled,
    refetchOnWindowFocus: false, refetchOnReconnect: false });
  const setup = useMutation({ mutationFn: (input: { expectedRevision: number; groups: Array<Omit<MultiFinalGroup, 'id'> & { registrationIds?: Array<string | null> }>; finals: MultiFinalDefinition[] }) => v1Post<MultiFinalView>(`${path}/setup`, input), onSuccess: refresh });
  const select = useMutation({ mutationFn: (input: { expectedRevision: number; finals: MultiFinalDefinition[] }) => v1Put<MultiFinalView>(`${path}/selection`, input), onSuccess: refresh });
  const updatePreliminary = useMutation({ mutationFn: (input: Parameters<typeof setup.mutateAsync>[0]) => v1Put<MultiFinalView>(`${path}/preliminary`, input), onSuccess: refresh });
  const reset = useMutation({ mutationFn: (input: { expectedRevision: number }) => v1Post<MultiFinalView>(`${path}/reset`, { ...input, confirmationText: '초기화한다' }), onSuccess: refresh });
  const preview = useMutation({ mutationFn: () => v1Post<MultiFinalPreview>(`${path}/preview`, {}) });
  const generate = useMutation({ mutationFn: (input: { expectedRevision: number; previewHash: string; requestId: string }) => v1Post<{ revision: number }>(`${path}/generate`, input), onSuccess: refresh });
  const assignmentPreview = useMutation({ mutationFn: (input: { expectedRevision: number; finalName: string; assignmentPolicy: MultiFinalPolicy; tiePicks?: MultiFinalTiePick[] }) =>
    v1Post<{ revision: number; finalName: string; registrationIds: Array<string | null>; assignmentPolicy: MultiFinalPolicy; sourceVersion: string }>(`${path}/assignment-preview`, input) });
  const assign = useMutation({ mutationFn: (input: { expectedRevision: number; finalName: string; registrationIds: string[]; assignmentPolicy: MultiFinalPolicy; sourceVersion: string; tiePicks?: MultiFinalTiePick[] }) =>
    v1Put<MultiFinalView>(`${path}/assignment`, input), onSuccess: refresh });
  return { view, setup, select, updatePreliminary, reset, preview, generate, assignmentPreview, assign };
}
