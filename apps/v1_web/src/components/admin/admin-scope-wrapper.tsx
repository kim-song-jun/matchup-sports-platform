'use client';

import type { ReactNode } from 'react';
import { OverlayScopeContext } from '@/components/v1-ui/overlay-scope';
import './admin-density.css';

export function AdminScopeWrapper({ children }: { children: ReactNode }) {
  return (
    <OverlayScopeContext.Provider value="tm-admin-scope">
      <div className="tm-admin-scope">{children}</div>
    </OverlayScopeContext.Provider>
  );
}
