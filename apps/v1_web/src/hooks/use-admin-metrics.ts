'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { AdminMetricsPeriod, AdminMetricsResponse } from '@/types/admin-metrics';

/** 어드민 사용자 지표(owner·ops). 기간을 바꾸는 동안 직전 기간 그림을 그대로 둔다. */
export function useAdminMetrics(days: AdminMetricsPeriod) {
  return useQuery({
    queryKey: v1Keys.adminMetrics(days),
    queryFn: () => v1Get<AdminMetricsResponse>('/admin/metrics', { days }),
    placeholderData: keepPreviousData,
  });
}
