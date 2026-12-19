'use client';

import { createContext, useContext } from 'react';

/** True under AdminShell. Portals render outside the shell root, so admin overlays read this to join the admin density scope. */
export const AdminScopeContext = createContext(false);

/** `tm-admin-scope` when rendered below AdminShell, otherwise an empty string (overlays used on non-admin surfaces keep the global scale). */
export function useAdminScopeClass(): string {
  return useContext(AdminScopeContext) ? 'tm-admin-scope' : '';
}
