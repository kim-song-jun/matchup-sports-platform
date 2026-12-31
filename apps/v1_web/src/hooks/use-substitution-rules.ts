'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { v1Keys } from '@/lib/query-keys';
import type { V1SubstitutionRule, V1SubstitutionStage } from '@/types/api';

export interface SubstitutionRulePayload {
  expectedVersion: string;
  scope: 'default' | V1SubstitutionStage;
  /** 생략하면 따로 정한 규칙을 지우고 공통 규칙을 따른다. */
  rule?: V1SubstitutionRule;
}

/** 교체 규칙은 대회가 시작된 뒤에도 바꿀 수 있어 대회 정보 저장과 길이 다르다. */
export function useUpdateSubstitutionRules(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: SubstitutionRulePayload) =>
      v1Patch<{ expectedVersion: string }>(`/admin/tournaments/${tournamentId}/substitution-rules`, payload),
    onSettled: () => queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) }),
  });
}
