"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRole } from "@/components/role-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { RefreshCw, Check, X, AlertTriangle } from "lucide-react";
import { money } from "@/lib/money";

type PendingQuote = {
  id: string;
  line_user_id: string;
  activity_code: string;
  activity_label: string | null;
  tour_date: string | null;
  guest_count: number;
  unit_price: number | null;
  total_price: number | null;
  currency: string;
  final_price: number | null;
  status: "pending" | "sent" | "rejected";
  notify_failed: boolean | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

const fmtTime = (s: string) =>
  new Date(s).toLocaleString("zh-TW", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function PendingQuotesPage() {
  const role = useRole();
  const canReview = role === "admin" || role === "customer_service";
  const supabase = createClient();

  const [pending, setPending] = useState<PendingQuote[]>([]);
  const [recent, setRecent] = useState<PendingQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [p, r] = await Promise.all([
      supabase.from("pending_quotes").select("*").eq("status", "pending").order("created_at", { ascending: false }).limit(100),
      supabase.from("pending_quotes").select("*").neq("status", "pending").order("reviewed_at", { ascending: false }).limit(20),
    ]);
    setPending((p.data as PendingQuote[]) || []);
    setRecent((r.data as PendingQuote[]) || []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  async function act(q: PendingQuote, action: "approve" | "reject") {
    if (action === "reject" && !confirm(`確定駁回這筆報價？客人會收到「轉真人客服」訊息並轉為真人接手。`)) return;
    // raw === undefined 代表沒動過這格 → 用 AI 原價；動過就必須是合法正數，
    // 不能讓 NaN/空字串默默退回 AI 原價（客服會以為送出的是自己改的金額）
    const raw = edited[q.id];
    let finalPrice: number | undefined;
    if (action === "approve" && raw !== undefined) {
      const n = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(n) || n <= 0) {
        toast.error("總價必須是大於 0 的數字");
        return;
      }
      finalPrice = n;
    }

    setBusy(q.id);
    try {
      const res = await fetch("/api/pending-quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: q.id, action, final_price: finalPrice }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "操作失敗");
      toast.success(action === "approve" ? "已送出報價給客人" : "已駁回並轉真人");
      setEdited((s) => {
        const next = { ...s };
        delete next[q.id];
        return next;
      });
      await fetchData();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl p-5">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-[#111827]">待審報價（一日遊）</h1>
          <p className="text-xs text-[#6b7280]">AI 依人數算好的一日遊報價，通過才會把金額送給客人；駁回則轉真人接手。</p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
          <RefreshCw className={`mr-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} />重新整理
        </Button>
      </div>

      {!canReview && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50/50 px-4 py-2 text-sm text-amber-800">
          你目前的角色沒有審核權限，以下僅供檢視。
        </div>
      )}

      {/* 待審 */}
      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
        <div className="border-b border-[#e5e7eb] bg-[#f9fafb] px-4 py-2 text-sm font-semibold text-[#111827]">
          待審核（{pending.length}）
        </div>
        {loading ? (
          <div className="px-4 py-8 text-center text-sm text-[#9ca3af]">載入中…</div>
        ) : pending.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-[#9ca3af]">目前沒有待審報價 🎉</div>
        ) : (
          <div className="divide-y divide-[#f0f0f0]">
            {pending.map((q) => (
              <div key={q.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-[180px] flex-1">
                  <div className="font-medium text-[#111827]">
                    {q.activity_label || q.activity_code}
                    {q.tour_date && <span className="ml-2 text-sm text-[#6b7280]">{q.tour_date}</span>}
                    <span className="ml-2 text-sm text-[#6b7280]">{q.guest_count} 人</span>
                    {/* 群組推播失敗 = 客人已被告知「確認中」但客服群沒收到卡片, 只能靠這頁補處理 */}
                    {q.notify_failed && (
                      <span className="ml-2 inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-xs font-normal text-red-700">
                        <AlertTriangle className="h-3 w-3" />群組未收到
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#9ca3af]">
                    {q.unit_price != null && `每人 ${money(q.unit_price, q.currency)}｜`}
                    客人 …{q.line_user_id.slice(-6)}｜{fmtTime(q.created_at)}
                  </div>
                </div>
                <div className="flex items-center gap-1 text-sm">
                  <span className="text-[#6b7280]">總價</span>
                  <Input
                    type="number"
                    className="h-8 w-28"
                    defaultValue={q.total_price ?? ""}
                    onChange={(e) => setEdited((s) => ({ ...s, [q.id]: e.target.value }))}
                    disabled={!canReview}
                  />
                </div>
                <div className="flex gap-2">
                  <Button size="sm" className="bg-[#1DB446] hover:bg-[#179a3b]" disabled={!canReview || busy === q.id} onClick={() => act(q, "approve")}>
                    <Check className="mr-1 h-4 w-4" />送出
                  </Button>
                  <Button size="sm" variant="outline" disabled={!canReview || busy === q.id} onClick={() => act(q, "reject")}>
                    <X className="mr-1 h-4 w-4" />駁回
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 最近已處理 */}
      {recent.length > 0 && (
        <div className="mt-6 overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
          <div className="border-b border-[#e5e7eb] bg-[#f9fafb] px-4 py-2 text-sm font-semibold text-[#111827]">最近已處理</div>
          <div className="divide-y divide-[#f0f0f0]">
            {recent.map((q) => (
              <div key={q.id} className="flex items-center justify-between px-4 py-2 text-sm">
                <div className="text-[#374151]">
                  {q.activity_label || q.activity_code} · {q.tour_date ?? "—"} · {q.guest_count} 人 ·{" "}
                  {money(q.final_price ?? q.total_price, q.currency)}
                </div>
                <div className="flex items-center gap-3">
                  <Badge variant={q.status === "sent" ? "default" : "secondary"} className={q.status === "sent" ? "bg-[#1DB446]" : ""}>
                    {q.status === "sent" ? "已送出" : "已駁回"}
                  </Badge>
                  <span className="text-xs text-[#9ca3af]">{q.reviewed_at ? fmtTime(q.reviewed_at) : ""}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
