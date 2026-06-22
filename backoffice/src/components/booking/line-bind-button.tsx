"use client";

import { useEffect, useMemo, useState } from "react";
import { Link2, Link2Off, Search } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";

interface Props {
  bookingId: string;
  // 目前綁定的 line_user_id（沒綁定則 null）
  lineUserId: string | null;
  // 訂單上的名稱 / 聯絡方式，用來「找候選」並排序
  representativeName: string;
  representativeContact: string | null;
  // 綁定/解除後通知父層更新 booking.line_user_id
  onBound: (lineUserId: string | null) => void;
  // 是否有編輯權限 (booking.bind)。false → 唯讀，看得到狀態但不能改
  canEdit: boolean;
}

interface LineUser {
  line_user_id: string;
  display_name: string | null;
  switched_at: string | null;
}

// 字串正規化：去空白轉小寫，方便比對名稱
function norm(s: string | null | undefined): string {
  return (s || "").trim().toLowerCase();
}

// 算候選跟訂單名稱的吻合分數（越高越像）。純為了把可能的人排前面，最終仍由人確認
function matchScore(u: LineUser, repName: string, contact: string): number {
  const dn = norm(u.display_name);
  if (!dn) return 0;
  const targets = [norm(repName), norm(contact)].filter((t) => t.length >= 2);
  let best = 0;
  for (const t of targets) {
    if (dn === t) best = Math.max(best, 100);
    else if (dn.includes(t) || t.includes(dn)) best = Math.max(best, 50);
  }
  return best;
}

export function LineBindButton({ bookingId, lineUserId, representativeName, representativeContact, onBound, canEdit }: Props) {
  const supabase = createClient();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [users, setUsers] = useState<LineUser[]>([]);
  const [search, setSearch] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  // 已綁定時，顯示對應的顯示名稱
  const [boundName, setBoundName] = useState<string | null>(null);

  // 已綁定 → 撈出顯示名稱秀在按鈕上（未綁定時不查，boundName 維持舊值但不會被顯示）
  useEffect(() => {
    if (!lineUserId) return;
    let cancelled = false;
    supabase
      .from("user_status")
      .select("display_name")
      .eq("line_user_id", lineUserId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setBoundName(data?.display_name || null);
      });
    return () => {
      cancelled = true;
    };
  }, [lineUserId, supabase]);

  async function loadUsers() {
    setLoading(true);
    // user_status 一個品牌通常數百筆內，直接全撈在前端排序即可
    const { data, error } = await supabase
      .from("user_status")
      .select("line_user_id, display_name, switched_at")
      .order("switched_at", { ascending: false })
      .limit(1000);
    if (error) {
      toast.error(error.message);
    } else {
      setUsers((data as LineUser[]) || []);
    }
    setLoading(false);
  }

  function handleOpen() {
    if (!canEdit) return;
    setSearch("");
    setOpen(true);
    loadUsers();
  }

  // 排序：吻合分數高的在前，其次照最近活動
  const ranked = useMemo(() => {
    const kw = norm(search);
    const scored = users
      .map((u) => ({ u, score: matchScore(u, representativeName, representativeContact || "") }))
      .filter(({ u }) => {
        if (!kw) return true;
        return norm(u.display_name).includes(kw) || norm(u.line_user_id).includes(kw);
      });
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.u.switched_at || "").localeCompare(a.u.switched_at || "");
    });
    return scored;
  }, [users, search, representativeName, representativeContact]);

  async function bind(targetId: string | null) {
    if (!canEdit) return;
    setSavingId(targetId || "__unbind__");
    const { error } = await supabase
      .from("bookings")
      .update({ line_user_id: targetId })
      .eq("id", bookingId);
    setSavingId(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(targetId ? "已綁定 LINE 客人" : "已解除綁定");
    onBound(targetId);
    setOpen(false);
  }

  const bound = !!lineUserId;
  const triggerClass = bound
    ? "border-green-200 bg-green-50 text-green-700"
    : "border-amber-200 bg-amber-50 text-amber-700";
  const triggerInner = bound ? (
    <>
      <Link2 className="h-3.5 w-3.5" />
      LINE：{boundName || `${lineUserId!.slice(0, 8)}…`}
    </>
  ) : (
    <>
      <Link2Off className="h-3.5 w-3.5" />
      綁定 LINE
    </>
  );

  // 沒有 booking.bind 權限 (viewer / tour_guide / accountant) → 唯讀：看得到狀態但不能開視窗改
  if (!canEdit) {
    return (
      <span
        title={bound ? "已綁定 LINE 客人" : "尚未綁定 LINE 客人（你沒有編輯權限）"}
        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${triggerClass}`}
      >
        {triggerInner}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        title={bound ? "已綁定 LINE 客人，點擊可更換或解除" : "此訂單尚未綁定 LINE 客人，AI 會把他當成「報名前」"}
        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${triggerClass} ${bound ? "hover:bg-green-100" : "hover:bg-amber-100"}`}
      >
        {triggerInner}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-lg flex-col">
          <DialogHeader>
            <DialogTitle>綁定 LINE 客人</DialogTitle>
          </DialogHeader>

          <p className="text-xs text-[#6b7280]">
            選對的人後，這位客人下次在 LINE 跟 AI 聊天時，會被認得是「報名後」客人。
            清單依「跟訂單名稱吻合度」排序，<span className="font-medium text-[#74a2b4]">建議</span>標記只是參考，請務必確認是同一人再綁定。
          </p>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9ca3af]" />
            <Input
              className="pl-8"
              placeholder="搜尋顯示名稱或 user id"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto rounded-md border border-[#e5e7eb] p-2">
            {loading ? (
              <p className="py-8 text-center text-sm text-[#9ca3af]">Loading...</p>
            ) : ranked.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#9ca3af]">
                {users.length === 0 ? "目前沒有任何 LINE 客人紀錄" : "沒有符合搜尋的客人"}
              </p>
            ) : (
              ranked.map(({ u, score }) => {
                const isCurrent = u.line_user_id === lineUserId;
                return (
                  <div
                    key={u.line_user_id}
                    className="flex items-center justify-between gap-2 rounded px-2 py-1.5 hover:bg-[#f9fafb]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-[#111827]">
                          {u.display_name || "（無顯示名稱）"}
                        </span>
                        {score >= 100 && (
                          <Badge variant="outline" className="border-[#74a2b4] bg-[#74a2b4]/10 text-[10px] text-[#5d8a9c]">
                            建議
                          </Badge>
                        )}
                        {score >= 50 && score < 100 && (
                          <Badge variant="outline" className="border-amber-200 bg-amber-50 text-[10px] text-amber-600">
                            可能
                          </Badge>
                        )}
                        {isCurrent && (
                          <Badge variant="outline" className="border-green-200 bg-green-50 text-[10px] text-green-700">
                            目前綁定
                          </Badge>
                        )}
                      </div>
                      <div className="truncate text-[10px] text-[#9ca3af]">{u.line_user_id}</div>
                    </div>
                    <Button
                      size="sm"
                      variant={isCurrent ? "outline" : "default"}
                      disabled={savingId !== null || isCurrent}
                      onClick={() => bind(u.line_user_id)}
                      className="shrink-0 text-xs"
                    >
                      {savingId === u.line_user_id ? "..." : isCurrent ? "已綁定" : "綁定"}
                    </Button>
                  </div>
                );
              })
            )}
          </div>

          <DialogFooter className="flex items-center justify-between sm:justify-between">
            {lineUserId ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={savingId !== null}
                onClick={() => bind(null)}
                className="text-red-500 hover:bg-red-50 hover:text-red-700"
              >
                <Link2Off className="mr-1 h-3.5 w-3.5" />
                解除綁定
              </Button>
            ) : (
              <span />
            )}
            <Button variant="outline" onClick={() => setOpen(false)}>關閉</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
