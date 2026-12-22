/** 목록을 가르는 주소 값 — 필터 시트를 여닫는 `filter` 는 같은 목록이다. */
export function listViewKey(searchParams: { toString(): string }): string {
  const params = new URLSearchParams(searchParams.toString());
  params.delete('filter');
  return params.toString();
}
