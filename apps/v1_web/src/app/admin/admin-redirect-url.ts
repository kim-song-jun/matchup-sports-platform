export type AdminRedirectSearchParams = Record<string, string | string[] | undefined>;

/**
 * 구 어드민 URL에서 신규 허브·상세 경로로 리다이렉트할 때 기존 쿼리 파라미터를 보존한다.
 * `forcedParams`는 대상 경로가 고정해야 하는 값(예: `tab=audit`, `format=staged`)으로,
 * 먼저 배치하고 들어온 쿼리에 같은 키가 있어도 대상 경로의 의미를 유지한다.
 */
export function buildAdminRedirectHref(
  pathname: string,
  incoming?: AdminRedirectSearchParams,
  forcedParams?: Record<string, string>,
): string {
  const query = new URLSearchParams();
  if (forcedParams) {
    for (const [key, value] of Object.entries(forcedParams)) {
      query.set(key, value);
    }
  }
  if (incoming) {
    for (const [key, value] of Object.entries(incoming)) {
      if (forcedParams && Object.prototype.hasOwnProperty.call(forcedParams, key)) continue;
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
        query.append(key, item);
      }
    }
  }
  const suffix = query.toString();
  return suffix ? `${pathname}?${suffix}` : pathname;
}
