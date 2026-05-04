"use client";

import { ReactNode } from "react";
import { Menu } from "lucide-react";
import { useSidebar } from "./sidebar-context";

export function MainContent({ children }: { children: ReactNode }) {
  const { collapsed, toggle, close } = useSidebar();

  return (
    <>
      {/* Backdrop — mobile only, tap outside to close sidebar */}
      {!collapsed && (
        <div
          className="fixed inset-0 z-40 bg-black/30 md:hidden"
          onClick={close}
        />
      )}

      {/* Main area: on mobile never shifts (sidebar overlays); on desktop shifts when open */}
      <div className={`flex h-screen flex-col transition-all duration-300 ${collapsed ? "ml-0" : "ml-0 md:ml-[260px]"}`}>
        {/* Top bar */}
        <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-border bg-white/90 px-6">
          <button
            onClick={toggle}
            suppressHydrationWarning
            className="rounded-md p-1.5 text-[#6b7280] transition-colors hover:bg-[#f3f4f6] hover:text-[#111827]"
            title={collapsed ? "展開側邊欄" : "收合側邊欄"}
          >
            <Menu className="h-5 w-5" />
          </button>
          <h2 className="text-[15px] font-semibold text-foreground">
            El Nido Go
          </h2>
        </header>
        {/* Page content */}
        <main className="flex-1 overflow-y-auto p-3 md:p-6">{children}</main>
      </div>
    </>
  );
}
