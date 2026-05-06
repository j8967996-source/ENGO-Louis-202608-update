"use client";

import { createContext, useContext } from "react";
import type { Role } from "@/lib/permissions";

const RoleContext = createContext<Role | null>(null);

export function RoleProvider({
  role,
  children,
}: {
  role: Role | null;
  children: React.ReactNode;
}) {
  return <RoleContext.Provider value={role}>{children}</RoleContext.Provider>;
}

// client component 用這個拿目前登入者的 role
// (server component 直接從 layout.tsx 取 user_metadata.role 即可)
export function useRole(): Role | null {
  return useContext(RoleContext);
}
