'use client';

import { createContext, startTransition, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { IsRestoringProvider, QueryClientProvider } from '@tanstack/react-query';
import {
  persistQueryClientRestore,
  persistQueryClientSubscribe,
  type PersistQueryClientProviderProps,
} from '@tanstack/react-query-persist-client';
import { isPublicPagePath } from '@/lib/public-page-paths';

/** Nothing reads it. React cannot see inside a page that has not hydrated, so a transition that changes any context above that page waits for it. */
const RestoreStartContext = createContext(false);

/**
 * The library's `PersistQueryClientProvider`, except that on a public page the restore starts only after the page has
 * hydrated. Restoring earlier breaks a page whose chunk is late: the `isRestoring` change makes React drop the server
 * HTML and show `loading.tsx`, and restored data in the first render does not match the server HTML.
 *
 * No query runs before the restore ends, and a chunk that failed early can stay pending forever. So a page the app gate
 * covers does not wait: its cover lifts only after `/auth/me` answers.
 */
export function PersistedQueryProvider({ children, persistOptions, onSuccess, onError, ...props }: PersistQueryClientProviderProps) {
  const pathname = usePathname();
  const [canRestore, setCanRestore] = useState(() => !isPublicPagePath(pathname));
  const [isRestoring, setIsRestoring] = useState(true);
  const latest = useRef({ persistOptions, onSuccess, onError });
  const didRestore = useRef(false);

  useEffect(() => {
    latest.current = { persistOptions, onSuccess, onError };
  });

  useEffect(() => {
    startTransition(() => setCanRestore(true));
  }, []);

  useEffect(() => {
    const options = { ...latest.current.persistOptions, queryClient: props.client };
    if (canRestore && !didRestore.current) {
      didRestore.current = true;
      persistQueryClientRestore(options)
        .then(() => latest.current.onSuccess?.())
        .catch(() => latest.current.onError?.())
        .finally(() => setIsRestoring(false));
    }
    return isRestoring ? undefined : persistQueryClientSubscribe(options);
  }, [props.client, canRestore, isRestoring]);

  return (
    <QueryClientProvider {...props}>
      <RestoreStartContext.Provider value={canRestore}>
        <IsRestoringProvider value={isRestoring}>{children}</IsRestoringProvider>
      </RestoreStartContext.Provider>
    </QueryClientProvider>
  );
}
