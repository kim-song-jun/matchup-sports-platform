'use client';

import { useEffect, useState } from 'react';

/**
 * 서버 검색 쿼리에 연결되는 입력값을 지연(debounce)해 매 키 입력마다 네트워크 요청이 나가는 것을 막는다.
 * 빈 문자열로 초기화할 때는 즉시 반영해 필터 리셋 체감 지연을 없앤다.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    if (value === '' || delayMs <= 0) {
      setDebounced(value);
      return;
    }
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
