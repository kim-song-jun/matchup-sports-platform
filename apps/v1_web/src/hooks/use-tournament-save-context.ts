'use client';

import { useCallback, useMemo, useRef } from 'react';
import { useUpdateSubstitutionRules, type SubstitutionRulePayload } from '@/hooks/use-substitution-rules';
import { usePatchPeriods } from '@/hooks/use-tournament-period-settings';
import { useV1AdminTournament, useV1UpdateTournament } from '@/hooks/admin/use-v1-admin-tournaments';
import type { V1UpdateTournamentPayload } from '@/types/api';

/** 섹션 폼의 저장 단계가 쓰는 호출 — 시트가 열린 시점의 CAS 버전을 기준으로 이어서 저장한다. */
export interface SaveContext {
  patchTournament(fields: Omit<V1UpdateTournamentPayload, 'expectedVersion'>): Promise<void>;
  patchPeriods: ReturnType<typeof usePatchPeriods>;
  patchSubstitutionRules(change: Omit<SubstitutionRulePayload, 'expectedVersion'>): Promise<void>;
}

export function useTournamentSaveContext(tournamentId: string, initialVersion?: string): SaveContext {
  const { refetch } = useV1AdminTournament(tournamentId);
  const { mutateAsync } = useV1UpdateTournament(tournamentId);
  const { mutateAsync: saveSubstitutionRule } = useUpdateSubstitutionRules(tournamentId);
  const versionRef = useRef<string | undefined>(initialVersion);
  const patchPeriods = usePatchPeriods(tournamentId, {
    getExpectedVersion: () => versionRef.current,
    onVersionChange: (next) => {
      if (next) versionRef.current = next;
    },
  });

  const patchTournament = useCallback(
    async (fields: Omit<V1UpdateTournamentPayload, 'expectedVersion'>): Promise<void> => {
      let expectedVersion = versionRef.current;
      if (!expectedVersion) {
        const { data } = await refetch({ throwOnError: true });
        if (!data) throw new Error('대회 정보를 다시 읽지 못했어요. 잠시 후 다시 시도해 주세요.');
        expectedVersion = data.updatedAt;
      }
      const updated = await mutateAsync({ ...fields, expectedVersion });
      if (updated?.updatedAt) versionRef.current = updated.updatedAt;
    },
    [mutateAsync, refetch],
  );

  const patchSubstitutionRules = useCallback(
    async (change: Omit<SubstitutionRulePayload, 'expectedVersion'>): Promise<void> => {
      let expectedVersion = versionRef.current;
      if (!expectedVersion) {
        const { data } = await refetch({ throwOnError: true });
        if (!data) throw new Error('대회 정보를 다시 읽지 못했어요. 잠시 후 다시 시도해 주세요.');
        expectedVersion = data.updatedAt;
      }
      const saved = await saveSubstitutionRule({ ...change, expectedVersion });
      if (saved?.expectedVersion) versionRef.current = saved.expectedVersion;
    },
    [refetch, saveSubstitutionRule],
  );

  return useMemo(
    () => ({ patchTournament, patchPeriods, patchSubstitutionRules }),
    [patchTournament, patchPeriods, patchSubstitutionRules],
  );
}
