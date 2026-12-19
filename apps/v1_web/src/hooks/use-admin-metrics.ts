'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { AdminMetricsPeriod, AdminMetricsResponse } from '@/types/admin-metrics';

// support 계정이 주소로 들어오면 서버가 403 PERMISSION_DENIED 로 막는다. 화면이 안내로 받는 상태라
// 클라이언트 오류 로그로 보내지 않는다.
const EXPECTED_ERROR_CODES = ['PERMISSION_DENIED'] as const;

/** 어드민 사용자 지표(owner·ops). 기간을 바꾸는 동안 직전 기간 그림을 그대로 둔다. */
export function useAdminMetrics(days: AdminMetricsPeriod) {
  return useQuery({
    queryKey: v1Keys.adminMetrics(days),
    queryFn: () => v1Get<AdminMetricsResponse>('/admin/metrics', { days }, { expectedErrorCodes: EXPECTED_ERROR_CODES }),
    placeholderData: keepPreviousData,
  });
}
