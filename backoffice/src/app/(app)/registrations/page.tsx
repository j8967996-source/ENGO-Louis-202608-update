"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Pencil, Copy, FilePlus, Trash2 } from "lucide-react";
import { useRole } from "@/components/role-provider";
import { naturalSortByCode } from "@/lib/natural-sort";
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
  matched_booking_id: string | null;
  created_at: string;
}
interface TourType { id: string; code: string; name: string }

// 需注意 = 有重大病史 / 慢性病 / 孕婦行動不便
// 註: 不會游泳「不算需注意」, 只是給導遊心理準備, 另以中性色標示
function travelerRisk(t: Traveler): boolean {
  return (t.conditions?.length ?? 0) > 0 || !!t.pregnant;
}

export default function RegistrationsPage() {
  const supabase = createClient();
  const role = useRole();
  const canDelete = role === "admin" || role === "customer_service"; // 只有 admin / 客服能刪單
  const [rows, setRows] = useState<Reg[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [tourTypes, setTourTypes] = useState<TourType[]>([]);
  // 建立訂單對話框
  const [createFor, setCreateFor] = useState<Reg | null>(null);
  const [cForm, setCForm] = useState({ tour_type_id: "", start_date: "", end_date: "" });
  const [creating, setCreating] = useState(false);
  // 刪單對話框
  const [deleteFor, setDeleteFor] = useState<Reg | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchRows = useCallback(async () => {
    const { data } = await supabase.from("registrations").select("*").order("created_at", { ascending: false });
    setRows((data as Reg[]) || []);
  }, []);
  useEffect(() => { fetchRows(); }, [fetchRows]);
  useEffect(() => {
    supabase.from("tour_types").select("id, code, name").eq("active", true).neq("code", "CUSTOM").order("code")
      .then(({ data }) => setTourTypes(naturalSortByCode((data as TourType[]) || [])));
  }, [supabase]);

  function openCreate(r: Reg) {
    const d = r.preferred_date || new Date().toISOString().slice(0, 10);
    setCForm({ tour_type_id: "", start_date: d, end_date: d });
    setCreateFor(r);
  }

  async function doCreate() {
    if (!createFor) return;
    if (!cForm.tour_type_id) { toast.error("請選團型"); return; }
    if (!cForm.start_date || !cForm.end_date) { toast.error("請填起訖日"); return; }
    if (cForm.end_date < cForm.start_date) { toast.error("迄日不能早於出發日"); return; }
    setCreating(true);
    const r = createFor;
    // 產 booking_number: BK-yyMMdd-seq
    const [yy, mm, dd] = cForm.start_date.split("-");
    const prefix = `BK-${yy.slice(2)}${mm}${dd}`;
    const { count } = await supabase.from("bookings").select("id", { count: "exact", head: true }).like("booking_number", `${prefix}%`);
    const booking_number = `${prefix}-${String((count || 0) + 1).padStart(3, "0")}`;
    // 健康摘要 → special_notes
    const healthLines = r.travelers
      .filter((t) => (t.conditions?.length ?? 0) > 0 || t.pregnant || t.allergy?.trim() || t.other?.trim() || t.can_swim === "不會")
      .map((t) => {
        const flags = [
          ...(t.conditions ?? []),
          t.pregnant ? `懷孕${t.pregnancy_weeks ? `${t.pregnancy_weeks}週` : ""}` : "",
          t.can_swim === "不會" ? "不會游泳" : "",
          t.allergy?.trim() ? `過敏:${t.allergy}` : "",
          t.other?.trim() ? `其他:${t.other}` : "",
        ].filter(Boolean);
        return `${t.name_zh || t.name_en || "?"}: ${flags.join("、")}`;
      });
    const notes = [r.tour_note, healthLines.length ? `【健康需注意】\n${healthLines.join("\n")}` : ""].filter(Boolean).join("\n\n") || null;

    const { data, error } = await supabase.from("bookings").insert({
      booking_number,
      start_date: cForm.start_date,
      end_date: cForm.end_date,
      representative_name: r.rep_name,
      representative_contact: r.rep_contact,
      tour_type_id: cForm.tour_type_id,
      status: "open",
      special_notes: notes,
    }).select("id").single();
    if (error) { toast.error(`建立失敗: ${error.message}`); setCreating(false); return; }
    const bookingId = (data as { id: string }).id;
    // 旅客 → guests (name_en NOT NULL)
    const guests = r.travelers.filter((t) => t.name_en?.trim()).map((t) => ({
      booking_id: bookingId, name_zh: t.name_zh || null, name_en: t.name_en, gender: t.gender || null, birthday: t.birthday || null,
    }));
    if (guests.length) await supabase.from("guests").insert(guests);
    // pax (容錯: 沒 migration 也不影響)
    await supabase.from("bookings").update({ pax: r.travelers.length } as Record<string, unknown>).eq("id", bookingId);
    // 標記報名已配對
    await supabase.from("registrations").update({ status: "handled", matched_booking_id: bookingId, updated_at: new Date().toISOString() }).eq("id", r.id);
    toast.success("已建立訂單,前往補齊資料");
    window.location.href = `/bookings/${bookingId}`;
  }

  async function setStatus(id: string, status: string) {
    const { error } = await supabase.from("registrations").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) toast.error(error.message);
    else fetchRows();
  }

  async function doDelete() {
    if (!deleteFor) return;
    setDeleting(true);
    const { error } = await supabase.from("registrations").delete().eq("id", deleteFor.id);
    setDeleting(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Registration deleted");
    setDeleteFor(null);
    fetchRows();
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
          <h1 className="text-2xl font-bold">Online Registrations ({rows.length})</h1>
          <p className="text-xs text-muted-foreground">Submissions from the public form /register.</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <a href="/registrations/form-settings" className={buttonVariants({ variant: "outline" })}>
            <Pencil className="mr-1.5 h-4 w-4" />Edit Form
          </a>
          <Button variant="outline" onClick={copyLink}>
            <Copy className="mr-1.5 h-4 w-4" />Copy Link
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
                <span className="text-xs text-muted-foreground">· {r.travelers.length} pax</span>
                {r.preferred_date && <span className="text-xs text-muted-foreground">· {r.preferred_date}</span>}
                {riskCount > 0 && <Badge className="bg-rose-100 text-rose-700 hover:bg-rose-100">⚠ {riskCount} need notice</Badge>}
                {needConsent && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">需收健康同意書</Badge>}
                {r.status === "handled" ? (
                  <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100">Handled</Badge>
                ) : (
                  <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">New</Badge>
                )}
                <span className="ml-auto text-[11px] text-muted-foreground">{formatDateTime(r.created_at)}</span>
              </div>

              {r.tour_note && <div className="mt-1 text-xs text-muted-foreground">備註:{r.tour_note}</div>}

              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setOpen((p) => { const n = new Set(p); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })}>
                  {isOpen ? "Collapse" : "View Detail"}
                </Button>
                {r.matched_booking_id
                  ? <a href={`/bookings/${r.matched_booking_id}`} className={buttonVariants({ size: "sm", variant: "outline" })}>View Booking</a>
                  : <Button size="sm" onClick={() => openCreate(r)}><FilePlus className="mr-1.5 h-4 w-4" />Create Booking</Button>}
                {r.status === "handled"
                  ? <Button size="sm" variant="outline" onClick={() => setStatus(r.id, "new")}>Mark as New</Button>
                  : <Button size="sm" variant="outline" onClick={() => setStatus(r.id, "handled")}>Mark Handled</Button>}
                {canDelete && (
                  <Button size="sm" variant="destructive" className="ml-auto" onClick={() => setDeleteFor(r)}>
                    <Trash2 className="mr-1.5 h-4 w-4" />Delete
                  </Button>
                )}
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
                        {t.can_swim && <span className={`rounded px-1.5 py-0.5 ${t.can_swim === "不會" ? "bg-sky-100 text-sky-700" : "bg-gray-100 text-gray-600"}`}>游泳:{t.can_swim}</span>}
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

      {/* 建立訂單對話框 — 補團型/起訖日, 其餘從報名帶入 */}
      <Dialog open={!!createFor} onOpenChange={(o) => !o && setCreateFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>建立訂單</DialogTitle></DialogHeader>
          {createFor && (
            <div className="space-y-3 py-1">
              <div className="rounded-md bg-muted/50 p-3 text-sm">
                <div className="font-semibold">{createFor.rep_name} · {createFor.rep_contact}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">{createFor.travelers.length} 位旅客將一併帶入訂單</div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">團型 *</Label>
                <select className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus:border-[#74a2b4]"
                  value={cForm.tour_type_id} onChange={(e) => setCForm({ ...cForm, tour_type_id: e.target.value })}>
                  <option value="">選團型…</option>
                  {tourTypes.map((t) => <option key={t.id} value={t.id}>{t.code} - {t.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">出發日 *</Label>
                  <Input type="date" value={cForm.start_date} onChange={(e) => setCForm({ ...cForm, start_date: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">迄日 *</Label>
                  <Input type="date" value={cForm.end_date} onChange={(e) => setCForm({ ...cForm, end_date: e.target.value })} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">建立後會帶入代表人、旅客名單、健康摘要(放備註),並標記此報名為已配對。</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateFor(null)}>取消</Button>
            <Button onClick={doCreate} disabled={creating}>{creating ? "建立中…" : "建立訂單"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 刪除報名 — 單次確認, 永久刪除無法復原 */}
      <Dialog open={!!deleteFor} onOpenChange={(o) => !o && setDeleteFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Registration</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Delete <span className="font-semibold text-foreground">{deleteFor?.rep_name}</span>&apos;s registration? This cannot be undone.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteFor(null)}>Cancel</Button>
            <Button variant="destructive" disabled={deleting} onClick={doDelete}>{deleting ? "Deleting…" : "Delete"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
