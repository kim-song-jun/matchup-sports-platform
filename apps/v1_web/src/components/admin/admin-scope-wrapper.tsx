'use client';

import type { ReactNode } from 'react';
import './admin-density.css';

export function AdminScopeWrapper({ children }: { children: ReactNode }) {
  return <div className="tm-admin-scope">{children}</div>;
}
