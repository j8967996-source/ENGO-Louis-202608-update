"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Pencil, Copy } from "lucide-react";
import { formatDateTime } from "@/lib/utils";
import { toast } from "sonner";

interface Traveler {
  name_zh?: string; name_en?: string; birthday?: string; gender?: string;
  can_swim?: string; conditions?: string[]; pregnant?: boolean; pregnancy_weeks?: string; allergy?: string; other?: string;
}
interface Reg {
  id: string;
  rep_name: string;
  rep_contact: string;
  preferred_date: string | null;
  tour_note: string | null;
  travelers: Traveler[];
  status: string;
  staff_note: string | null;
  created_at: string;
}

// 高風險 = 有重大病史 / 不會游泳 / 孕婦行動不便 / 慢性病
function travelerRisk(t: Traveler): boolean {
  return (t.conditions?.length ?? 0) > 0 || t.can_swim === "不會" || !!t.pregnant;
}

export default function RegistrationsPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<Reg[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const fetchRows = useCallback(async () => {
    const { data } = await supabase.from("registrations").select("*").order("created_at", { ascending: false });
    setRows((data as Reg[]) || []);
  }, []);
  useEffect(() => { fetchRows(); }, [fetchRows]);

  async function setStatus(id: string, status: string) {
    const { error } = await supabase.from("registrations").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) toast.error(error.message);
    else fetchRows();
  }

  function copyLink() {
    const url = `${window.location.origin}/register`;
    navigator.clipboard.writeText(url).then(
      () => toast.success(`已複製報名表連結:${url}`),
      () => toast.error("複製失敗"),
    );
  }

  if (!rows) return <div className="text-sm text-muted-foreground">載入中…</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">線上報名 ({rows.length})</h1>
          <p className="text-xs text-muted-foreground">客人從公開報名表 /register 送來的資料。⚠ = 有健康風險需注意。</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <a href="/registrations/form-settings" className={buttonVariants({ variant: "outline" })}>
            <Pencil className="mr-1.5 h-4 w-4" />編輯表單
          </a>
          <Button variant="outline" onClick={copyLink}>
            <Copy className="mr-1.5 h-4 w-4" />複製報名表連結
          </Button>
        </div>
      </div>

      {rows.length === 0 && <div className="text-sm text-muted-foreground">還沒有報名資料。</div>}

      {rows.map((r) => {
        const riskCount = r.travelers.filter(travelerRisk).length;
        const needConsent = r.travelers.some((t) => (t.conditions?.length ?? 0) > 0 || t.pregnant);
        const isOpen = open.has(r.id);
        return (
          <Card key={r.id} className={r.status === "handled" ? "opacity-60" : ""}>
            <CardContent className="py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{r.rep_name}</span>
                <span className="text-sm text-muted-foreground">{r.rep_contact}</span>
                <span className="text-xs text-muted-foreground">· {r.travelers.length} 人</span>
                {r.preferred_date && <span className="text-xs text-muted-foreground">· 出發 {r.preferred_date}</span>}
                {riskCount > 0 && <Badge className="bg-rose-100 text-rose-700 hover:bg-rose-100">⚠ {riskCount} 位需注意</Badge>}
                {needConsent && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">需收健康同意書</Badge>}
                {r.status === "handled" ? (
                  <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100">已處理</Badge>
                ) : (
                  <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">新</Badge>
                )}
                <span className="ml-auto text-[11px] text-muted-foreground">{formatDateTime(r.created_at)}</span>
              </div>

              {r.tour_note && <div className="mt-1 text-xs text-muted-foreground">備註:{r.tour_note}</div>}

              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setOpen((p) => { const n = new Set(p); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })}>
                  {isOpen ? "收合" : "看旅客明細"}
                </Button>
                {r.status === "handled"
                  ? <Button size="sm" variant="outline" onClick={() => setStatus(r.id, "new")}>標回「新」</Button>
                  : <Button size="sm" onClick={() => setStatus(r.id, "handled")}>標為已處理</Button>}
              </div>

              {isOpen && (
                <div className="mt-3 space-y-2 border-t pt-3">
                  {r.travelers.map((t, i) => (
                    <div key={i} className={`rounded-md border p-2.5 text-sm ${travelerRisk(t) ? "border-rose-200 bg-rose-50/40" : ""}`}>
                      <div className="font-medium">
                        {t.name_zh || "—"} {t.name_en && <span className="text-muted-foreground">/ {t.name_en}</span>}
                        {travelerRisk(t) && <span className="ml-1.5 text-rose-600">⚠</span>}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {[t.gender === "M" ? "男" : t.gender === "F" ? "女" : null, t.birthday].filter(Boolean).join(" · ") || "—"}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                        {t.can_swim && <span className={`rounded px-1.5 py-0.5 ${t.can_swim === "不會" ? "bg-rose-100 text-rose-700" : "bg-gray-100 text-gray-600"}`}>游泳:{t.can_swim}</span>}
                        {(t.conditions ?? []).map((c) => <span key={c} className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-700">{c}</span>)}
                        {t.pregnant && <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-700">懷孕{t.pregnancy_weeks ? ` ${t.pregnancy_weeks}週` : ""}</span>}
                        {t.allergy && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">過敏:{t.allergy}</span>}
                        {t.other && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-gray-600">其他:{t.other}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
