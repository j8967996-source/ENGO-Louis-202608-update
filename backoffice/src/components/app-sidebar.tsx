"use client";

import { useEffect, useState, useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime } from "@/lib/utils";
import {
  CalendarDays, BookOpen, Users, Map, ScanLine,
  Compass, UserCheck, Package, Tag, CreditCard, UserCog, Layers,
  MessageSquare, Bot, Database, Waves, ChevronLeft, ChevronDown, Receipt, Calculator, Hotel, LayoutDashboard, ClipboardList, BarChart3,
} from "lucide-react";
import { useSidebar } from "./sidebar-context";
import { canAccessPath, type Role } from "@/lib/permissions";

const transactionItems = [
  { title: "Dashboard",       href: "/dashboard",       icon: LayoutDashboard },
  { title: "Calendar",        href: "/",               icon: CalendarDays },
  { title: "Bookings",        href: "/bookings",        icon: BookOpen },
  { title: "Groups",          href: "/groups",          icon: Users },
  { title: "Registrations",   href: "/registrations",   icon: ClipboardList },
  { title: "Bills",           href: "/bills",           icon: Receipt },
  { title: "Reconciliation",  href: "/reconciliation",  icon: ScanLine },
  { title: "Report Builder",  href: "/reports",         icon: BarChart3 },
];

const masterItems = [
  { title: "Tour Types",         href: "/masters/tour-types",         icon: Compass },
  { title: "Guides",             href: "/masters/guides",             icon: UserCheck },
  { title: "Service Items",      href: "/masters/service-items",      icon: Package },
  { title: "Pricing",            href: "/masters/pricing/grid",       icon: Tag },
  { title: "Transaction Codes",  href: "/masters/transaction-codes",  icon: CreditCard },
  { title: "Vendors",            href: "/masters/vendors",            icon: Map },
  { title: "Hotels",             href: "/masters/hotels",             icon: Hotel },
  { title: "Cost Types",         href: "/masters/cost-types",         icon: Layers },
  { title: "Users",              href: "/masters/users",              icon: UserCog },
];

const salesToolsItems = [
  { title: "Quote",            href: "/sales-tools/quote",            icon: Calculator },
  { title: "待審報價",          href: "/sales-tools/pending-quotes",   icon: Receipt },
];

const aiItems = [
  { title: "Chat Management", href: "/chat-management",      icon: MessageSquare },
  { title: "AI Models",       href: "/masters/ai-models",    icon: Bot },
  { title: "Knowledge Base",  href: "/masters/knowledge-base", icon: Database },
];

interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  booking_id: string | null;
  is_read: boolean;
  created_at: string;
}

// 通知類型 → emoji 對應表
const NOTIFICATION_EMOJI: Record<string, string> = {
  room_change: "🏨",
  dates_change: "📅",
  status_change: "🔄",
  booking_created: "➕",
  group_starting_tomorrow: "👥",
  booking_starting_tomorrow: "📋",
  early_flight_tomorrow: "✈️",
  flight_time_missing: "⏰",
  registration_created: "📝",
};

export function AppSidebar({ username, role }: { username: string; role: Role | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createClient();
  const { collapsed, close } = useSidebar();

  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifications, setShowNotifications] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  // Collapsed section labels — persisted across reloads via localStorage.
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());

  // Load collapse state once on mount.
  useEffect(() => {
    try {
      const saved = localStorage.getItem("sidebar-collapsed-sections");
      if (saved) setCollapsedSections(new Set(JSON.parse(saved)));
    } catch {}
  }, []);

  function toggleSection(label: string) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      try {
        localStorage.setItem("sidebar-collapsed-sections", JSON.stringify([...next]));
      } catch {}
      return next;
    });
  }

  // 收 sidebar 時順手關 dropdown, 避免手機收合動畫帶著一大坨通知 DOM 一起滑, GPU 卡頓
  useEffect(() => {
    if (collapsed) setShowNotifications(false);
  }, [collapsed]);

  // 拿當前登入者 id (通知是 per-user 的)
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setCurrentUserId(user?.id ?? null);
    });
  }, []);

  const fetchNotifications = useCallback(async () => {
    if (!currentUserId) return;
    // 撈最近 50 筆 (含已讀, 才能讓使用者標回未讀); unreadCount 另外算
    const [listRes, countRes] = await Promise.all([
      supabase
        .from("notifications")
        .select("*")
        .eq("user_id", currentUserId)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", currentUserId)
        .eq("is_read", false),
    ]);
    setNotifications((listRes.data as Notification[]) || []);
    setUnreadCount(countRes.count || 0);
  }, [currentUserId]);

  // Realtime: 通知有任何變動就 refetch (取代 30s polling, 多分頁也只開一條 channel)
  useEffect(() => {
    if (!currentUserId) return;
    fetchNotifications();
    const channel = supabase
      .channel(`notifications:${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${currentUserId}`,
        },
        () => fetchNotifications()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchNotifications, currentUserId]);

  async function setRead(id: string, isRead: boolean) {
    await supabase.from("notifications").update({ is_read: isRead }).eq("id", id);
    fetchNotifications();
  }

  async function markAllRead() {
    if (!currentUserId) return;
    await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("user_id", currentUserId)
      .eq("is_read", false);
    fetchNotifications();
    setShowNotifications(false);
  }

  function isActive(href: string) {
    if (href === "/") return pathname === "/";
    return pathname.startsWith(href);
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  function renderSection(label: string, items: typeof transactionItems) {
    // 依角色過濾, 進不去的就連選單都不顯示
    const visible = items.filter((item) => canAccessPath(role, item.href));
    if (visible.length === 0) return null;
    const isCollapsed = collapsedSections.has(label);
    return (
      <div className="mb-6">
        <button
          type="button"
          onClick={() => toggleSection(label)}
          className="mb-2 flex w-full items-center justify-between px-3 text-[11px] font-semibold uppercase tracking-wider text-white/70 hover:text-white transition-colors"
        >
          <span>{label}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${isCollapsed ? "-rotate-90" : ""}`}
          />
        </button>
        {!isCollapsed && (
          <ul className="space-y-1">
            {visible.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  onClick={() => { if (window.innerWidth < 768) close(); }}
                  className={`flex items-center gap-3 rounded-md px-3 py-2 text-[15px] font-medium transition-colors ${
                    isActive(item.href)
                      ? "bg-white/25 text-white font-semibold"
                      : "text-white/70 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  {item.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <aside suppressHydrationWarning className={`fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col bg-[#74a2b4] transition-transform duration-300 ${collapsed ? "-translate-x-full" : "translate-x-0"}`}>
      {/* Logo + Notification Bell */}
      <div className="flex h-[60px] items-center justify-between border-b border-white/20 px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/25">
            <Waves className="h-6 w-6 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-white">El Nido Go</h1>
            <p className="text-[11px] text-white/60">Back Office</p>
          </div>
        </div>
        {/* Notification Bell + Collapse Arrow */}
        <div className="flex items-center gap-1">
        <div className="relative">
          <button
            suppressHydrationWarning
            onClick={() => setShowNotifications(!showNotifications)}
            className="relative rounded-md p-1.5 text-white/70 transition-colors hover:bg-white/15 hover:text-white"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </button>

          {/* Notification Dropdown */}
          {showNotifications && (
            <div className="absolute left-0 top-full mt-2 w-80 rounded-xl border border-[#e5e7eb] bg-white shadow-lg z-[100]">
              <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
                <span className="text-sm font-semibold text-[#111827]">Notifications</span>
                {unreadCount > 0 && (
                  <button onClick={markAllRead} className="text-[11px] text-[#74a2b4] hover:underline">
                    Mark all read
                  </button>
                )}
              </div>
              <div className="max-h-[400px] overflow-y-auto">
                {notifications.length === 0 ? (
                  <div className="p-6 text-center text-sm text-[#9ca3af]">No new notifications</div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`group relative border-b border-[#f3f4f6] px-4 py-3 hover:bg-[#f9fafb] cursor-pointer ${
                        n.is_read ? "opacity-60" : ""
                      }`}
                      onClick={() => {
                        if (!n.is_read) setRead(n.id, true);
                        if (n.booking_id) {
                          router.push(`/bookings/${n.booking_id}`);
                          setShowNotifications(false);
                        } else if (n.type === "registration_created") {
                          router.push("/registrations");
                          setShowNotifications(false);
                        }
                      }}
                    >
                      <div className="flex items-start gap-2">
                        {!n.is_read && (
                          <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#74a2b4]" />
                        )}
                        <span className="mt-0.5 text-base">
                          {NOTIFICATION_EMOJI[n.type] || "🔔"}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-semibold text-[#111827]">{n.title}</div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280] whitespace-pre-line">{n.message}</div>
                          <div className="mt-1 text-[10px] text-[#9ca3af]">
                            {formatDateTime(n.created_at)}
                          </div>
                        </div>
                        <button
                          onClick={(e) => { e.stopPropagation(); setRead(n.id, !n.is_read); }}
                          className="opacity-0 group-hover:opacity-100 text-[10px] text-[#74a2b4] hover:underline shrink-0"
                          title={n.is_read ? "標回未讀" : "標已讀"}
                        >
                          {n.is_read ? "未讀" : "已讀"}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
          {/* Collapse arrow */}
          <button
            suppressHydrationWarning
            onClick={close}
            className="rounded-md p-1.5 text-white/70 hover:bg-white/15 hover:text-white transition-colors"
            title="收合側邊欄"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {renderSection("Transactions", transactionItems)}
        {renderSection("Sales Tools", salesToolsItems)}
        {renderSection("Masters", masterItems)}
        {renderSection("AI Chatbot", aiItems)}
      </nav>

      {/* Footer */}
      <div className="border-t border-white/20 px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/25 text-xs font-semibold text-white">
              {username.charAt(0).toUpperCase()}
            </div>
            <span className="text-xs text-white/80">{username}</span>
          </div>
          <button
            suppressHydrationWarning
            onClick={handleLogout}
            className="rounded px-2 py-1 text-xs text-white/70 transition-colors hover:bg-white/15 hover:text-white/70"
          >
            Logout
          </button>
        </div>
      </div>
    </aside>
  );
}
