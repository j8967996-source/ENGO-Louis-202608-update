"use client";

// Group 詳情頁的 HTT 出海訂單區塊 (v2: 多筆 push 支援 + draft 編輯)
//   - 列出該 group 的所有 htt_pushes
//   - [+ Add Tour] 建草稿: 可勾選哪些 bookings 的 guests 要包含 + 手動加導遊/helper
//   - 草稿可編輯/刪除; 確認後 push 到 HTT

import { useEffect, useState, useCallback } from "react";
import { Anchor, CheckCircle2, AlertCircle, X, Plus, Pencil, Trash2, Send, FileText, RefreshCw, AlertTriangle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { formatDateTime } from "@/lib/utils";

interface GroupProps {
  id: string;
  group_number: string;
  start_date: string;
  end_date: string;
}

interface BookingForPush {
  id: string;
  booking_number: string;
  representative_name: string;
  guest_count: number;
  guests: { id: string; name_en: string; age: number | null; gender: string | null }[];
}

interface HttRoute {
  id: string;
  name: string;
  default_is_private: boolean;
  default_boat_type: string;
  default_lagoon_fee: number;
}

interface HttActualState {
  status?: string;
  pax_count?: number | null;
  guest_count?: number | null;
  tour_date?: string | null;
  is_private?: boolean | null;
  boat_type?: string | null;
  route_id?: string | null;
  route_name?: string | null;
  total_amount?: number | null;
  deleted_at?: string | null;
  htt_updated_at?: string | null;
  missing?: boolean;
}

interface HttPush {
  id: string;
  booking_id: string | null;
  group_id: string | null;
  status: "draft" | "pushing" | "pushed" | "pushed_partial";
  htt_booking_id: string | null;
  htt_booking_number: string | null;
  tour_date: string;
  tour_time: string;
  route_id: string | null;
  route_name: string | null;
  boat_type: string | null;
  is_private: boolean | null;
  guests: { name: string; age: number | null; gender: "M" | "F" | null; source_booking_id?: string | null }[];
  pax_count: number | null;
  total_amount: number | null;
  pushed_at: string | null;
  pushed_by: string | null;
  htt_synced_at: string | null;
  htt_actual_state: HttActualState | null;
}

export function HttGroupSection({
  group,
  bookings,
}: {
  group: GroupProps;
  bookings: BookingForPush[];
}) {
  const [pushes, setPushes] = useState<HttPush[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<HttPush | null>(null);
  const [userNames, setUserNames] = useState<Record<string, string>>({});

  useEffect(() => {
    const supabase = createClient();
    supabase
      .from("backoffice_users")
      .select("username, display_name")
      .then(({ data }) => {
        const m: Record<string, string> = {};
        (data || []).forEach((u: { username?: string; display_name?: string }) => {
          if (u.username && u.display_name) m[u.username] = u.display_name;
        });
        setUserNames(m);
      });
  }, []);

  const refetch = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/htt/pushes?group_id=${group.id}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setPushes(data.pushes || []);
    setLoading(false);
  }, [group.id]);

  useEffect(() => { refetch(); }, [refetch]);

  async function handleDelete(p: HttPush) {
    // pushed_partial 也算「HTT 端有 booking」, delete 訊息要走同一條
    const isPushed = p.status === "pushed" || p.status === "pushed_partial";
    const msg = isPushed
      ? `Remove this ENGO record? (Only deletes from ENGO — HTT booking ${p.htt_booking_number || ""} is unchanged)`
      : `Delete this draft tour (${p.tour_date} · ${p.route_name || "?"})?`;
    if (!confirm(msg)) return;
    const res = await fetch(`/api/htt/pushes/${p.id}`, { method: "DELETE" });
    if (!res.ok) {
      const r = await res.json().catch(() => ({}));
      toast.error(r.error || "Delete failed");
      return;
    }
    toast.success(isPushed ? "ENGO record removed" : "Draft deleted");
    refetch();
  }

  async function handlePush(p: HttPush) {
    if (!confirm(`Push this group tour to HTT? (${p.guests.length} guests, ${p.tour_date} ${p.tour_time}, Route ${p.route_name || "?"})`)) return;
    const res = await fetch(`/api/htt/pushes/${p.id}/push`, { method: "POST" });
    const r = await res.json().catch(() => ({}));
    if (!res.ok || !r.success) {
      toast.error(r.error || `Push failed (${res.status})`);
      return;
    }
    toast.success(`HTT booked! ${r.htt_booking_number || r.htt_booking_id}`);
    refetch();
  }

  async function syncOne(pushId: string, showToast = false) {
    const res = await fetch(`/api/htt/pushes/${pushId}/sync`, { method: "POST" });
    if (showToast) {
      const r = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(r.error || "Sync failed");
      else toast.success("Synced from HTT");
    }
    return res.ok;
  }

  useEffect(() => {
    // pushed + pushed_partial 都自動 sync (partial 尤其需要看 HTT 端 guests 補了沒)
    const pushedIds = pushes
      .filter((p) => p.status === "pushed" || p.status === "pushed_partial")
      .map((p) => p.id);
    if (pushedIds.length === 0) return;
    let cancelled = false;
    (async () => {
      await Promise.all(pushedIds.map((id) => syncOne(id, false)));
      if (!cancelled) refetch();
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pushes.map((p) => p.id).sort().join(",")]);

  return (
    <>
      <div className="rounded-xl border border-[#e5e7eb] bg-white px-5 py-4 shadow-sm shadow-black/[0.03]">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Anchor className="h-5 w-5 text-[#74a2b4]" />
            <span className="text-sm font-semibold text-[#111827]">HTT Tours (Group)</span>
            <span className="text-xs text-[#9ca3af]">({pushes.length})</span>
          </div>
          <Button
            size="sm"
            onClick={() => { setEditTarget(null); setDialogOpen(true); }}
          >
            <Plus className="mr-1 h-4 w-4" />
            Add Tour
          </Button>
        </div>

        {loading ? (
          <p className="text-xs text-[#9ca3af]">Loading…</p>
        ) : pushes.length === 0 ? (
          <p className="text-xs text-[#9ca3af] py-2">No tours yet. Click <strong>Add Tour</strong> to create a draft.</p>
        ) : (
          <div className="space-y-2">
            {pushes.map((p) => (
              <PushCard
                key={p.id}
                push={p}
                bookings={bookings}
                userNames={userNames}
                onEdit={() => { setEditTarget(p); setDialogOpen(true); }}
                onDelete={() => handleDelete(p)}
                onPush={() => handlePush(p)}
                onSync={async () => { await syncOne(p.id, true); refetch(); }}
              />
            ))}
          </div>
        )}
      </div>

      {dialogOpen && (
        <PushDialog
          group={group}
          bookings={bookings}
          editTarget={editTarget}
          onClose={() => setDialogOpen(false)}
          onSaved={() => { setDialogOpen(false); refetch(); }}
        />
      )}
    </>
  );
}

function PushCard({
  push: p,
  bookings,
  userNames,
  onEdit,
  onDelete,
  onPush,
  onSync,
}: {
  push: HttPush;
  bookings: BookingForPush[];
  userNames: Record<string, string>;
  onEdit: () => void;
  onDelete: () => void;
  onPush: () => void;
  onSync: () => void;
}) {
  // status 共四態: draft / pushing / pushed / pushed_partial
  const isPartial = p.status === "pushed_partial";
  const isPushing = p.status === "pushing";
  const isPushed = p.status === "pushed" || isPartial;     // 「HTT 端有 booking」
  const a = p.htt_actual_state;
  const httDeleted = isPushed && (a?.missing || !!a?.deleted_at);
  const paxMismatch = isPushed && a && !a.missing && a.guest_count !== null && a.guest_count !== undefined && p.pax_count !== null && a.guest_count !== p.pax_count;
  const statusOnHold = isPushed && a?.status === "On Hold";
  // HTT 那邊可能改過 is_private / route / 金額, 用 sync 回來的 actual_state 為準顯示.
  const hasFreshActual = isPushed && a && !a.missing && !a.deleted_at;
  const displayIsPrivate = hasFreshActual && a.is_private !== undefined ? !!a.is_private : !!p.is_private;
  const privateMismatch = hasFreshActual && a.is_private !== undefined && !!a.is_private !== !!p.is_private;
  const displayRouteName = hasFreshActual && a.route_name ? a.route_name : (p.route_name ?? null);
  const routeMismatch = hasFreshActual && !!a.route_name && a.route_name !== p.route_name;
  const displayTotal = hasFreshActual && a.total_amount != null ? a.total_amount : p.total_amount;
  const totalMismatch = hasFreshActual && a.total_amount != null && p.total_amount != null && Number(a.total_amount) !== Number(p.total_amount);

  // 計算這 push 影響到哪些 bookings (從 guests source_booking_id)
  const affectedBookingIds = new Set(p.guests.map((g) => g.source_booking_id).filter((x) => !!x) as string[]);

  const statusLabel = isPushing ? "Pushing…" : isPartial ? "Pushed (Partial)" : isPushed ? "Pushed" : "Draft";
  const pax = p.pax_count ?? p.guests.length;

  return (
    <div
      className={`rounded-md border border-l-4 bg-white ${
        httDeleted ? "border-l-red-500"
        : isPartial ? "border-l-orange-500"
        : isPushing ? "border-l-blue-500"
        : isPushed ? "border-l-emerald-500"
        : "border-l-amber-500"
      }`}
    >
      <div className="grid grid-cols-[72px_1fr_auto] items-center gap-4 px-4 py-3">
        {/* 大寫 Tour 字母 + Private/Group 色塊 */}
        <div className="text-center">
          <div className="text-[10px] uppercase tracking-widest text-[#9ca3af]">Tour</div>
          <div
            className="text-3xl font-bold text-[#74a2b4] leading-tight"
            title={routeMismatch ? `HTT 端已改路線為 ${displayRouteName} (ENGO 原推: ${p.route_name})` : undefined}
          >
            {displayRouteName || "—"}{routeMismatch ? <span className="text-amber-500 text-base">*</span> : null}
          </div>
          <div
            className={`mt-1 inline-block rounded-full text-[9px] font-semibold uppercase tracking-wider px-2 py-[1px] ${
              displayIsPrivate ? "bg-[#74a2b4]/30 text-[#1a5c4e]" : "bg-[#e8f5f1] text-[#1a5c4e]"
            }`}
            title={privateMismatch ? `HTT 端已改為 ${displayIsPrivate ? "Private" : "Group"} (ENGO 原推: ${p.is_private ? "Private" : "Group"})` : undefined}
          >
            {displayIsPrivate ? "Private" : "Group"}{privateMismatch ? " *" : ""}
          </div>
        </div>

        {/* 主資訊兩行 */}
        <div className="min-w-0">
          <div className="flex items-baseline gap-3 text-base font-semibold text-[#111827] truncate">
            <span>{p.tour_date} {p.tour_time?.slice(0, 5)}</span>
            <span className="text-[#d1d5db] font-normal">·</span>
            <span>{pax} pax</span>
            {isPushed && displayTotal !== null && (
              <>
                <span className="text-[#d1d5db] font-normal">·</span>
                <span title={totalMismatch ? `HTT 端目前 PHP ${Number(a?.total_amount).toLocaleString()} (ENGO 原推: PHP ${Number(p.total_amount).toLocaleString()})` : undefined}>
                  PHP {Number(displayTotal).toLocaleString()}{totalMismatch ? <span className="text-amber-500"> *</span> : null}
                </span>
              </>
            )}
            {isPushed && p.htt_booking_number && (
              <span className="ml-auto font-mono text-xs font-normal text-emerald-700 shrink-0">{p.htt_booking_number}</span>
            )}
          </div>
          <div className="mt-0.5 text-xs text-[#6b7280] truncate">
            <span className={
              isPushing ? "text-blue-700 font-medium"
              : isPartial ? "text-orange-700 font-medium"
              : isPushed ? "text-emerald-700 font-medium"
              : "text-amber-700 font-medium"
            }>{statusLabel}</span>
            {p.boat_type && (
              <>
                <span className="mx-2 text-[#d1d5db]">·</span>
                <span>{p.boat_type}</span>
              </>
            )}
            {isPushed && p.pushed_at && (
              <>
                <span className="mx-2 text-[#d1d5db]">·</span>
                <span>{p.pushed_by ? `${userNames[p.pushed_by] || p.pushed_by} ` : ""}{formatDateTime(p.pushed_at)}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* draft: 可編輯 / 刪 / 推 */}
          {!isPushed && !isPushing && (
            <>
              <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="mr-1 h-3 w-3" />Edit</Button>
              <Button size="sm" variant="outline" className="text-red-600" onClick={onDelete}><Trash2 className="mr-1 h-3 w-3" />Delete</Button>
              <Button size="sm" onClick={onPush}><Send className="mr-1 h-3 w-3" />Push</Button>
            </>
          )}
          {/* pushing: 鎖死 */}
          {isPushing && (
            <span className="text-xs font-medium text-blue-600 px-2">Pushing…</span>
          )}
          {/* pushed / pushed_partial: 可 sync; httDeleted 才允許 cleanup */}
          {isPushed && (
            <Button size="sm" variant="outline" onClick={onSync} title="Sync from HTT">
              <RefreshCw className="h-3 w-3" />
            </Button>
          )}
          {isPushed && httDeleted && (
            <Button size="sm" variant="outline" onClick={onDelete} className="text-red-600 border-red-300" title="Clean up ENGO record">
              <Trash2 className="mr-1 h-3 w-3" />Clean up
            </Button>
          )}
        </div>
      </div>

      {/* Includes (group only) */}
      {affectedBookingIds.size > 0 && (
        <div className="px-4 pb-2 -mt-1 text-xs text-[#9ca3af] truncate">
          Includes:
          {Array.from(affectedBookingIds).map((bid, i) => {
            const b = bookings.find((x) => x.id === bid);
            return (
              <span key={bid}>
                {i > 0 && <span className="mx-1">,</span>}
                <span className="font-mono ml-1">{b?.booking_number || bid.slice(0, 8)}</span>
              </span>
            );
          })}
        </div>
      )}

      {/* 警告 */}
      {(httDeleted || paxMismatch || statusOnHold || isPartial) && (
        <div className="px-4 pb-2 pt-1 border-t border-[#f3f4f6] flex flex-wrap items-center gap-x-3 text-xs">
          <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0" />
          {httDeleted && (
            <span className="text-red-700 font-medium">
              {a?.missing ? "HTT 找不到此 booking" : `已被 HTT 刪除 (${a?.deleted_at?.slice(0, 10)})`}
            </span>
          )}
          {paxMismatch && (
            <span className="text-amber-700">
              人數不一致: ENGO {p.pax_count} / HTT {a?.guest_count}
            </span>
          )}
          {statusOnHold && (
            <span className="text-amber-700">HTT 那邊還在 On Hold 沒 release</span>
          )}
          {isPartial && (
            <span className="text-orange-700 font-medium">部分推送 — HTT booking 已建但 guests 失敗, 請去 HTT 後台補 guests 或刪 booking 重來</span>
          )}
        </div>
      )}
    </div>
  );
}

function PushDialog({
  group,
  bookings,
  editTarget,
  onClose,
  onSaved,
}: {
  group: GroupProps;
  bookings: BookingForPush[];
  editTarget: HttPush | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = !!editTarget;
  const [routes, setRoutes] = useState<HttRoute[] | null>(null);
  const [lockedDates, setLockedDates] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);

  const [tourDate, setTourDate] = useState(editTarget?.tour_date || group.start_date);
  const [tourTime, setTourTime] = useState(editTarget?.tour_time?.slice(0, 5) || "09:00");
  const [routeId, setRouteId] = useState(editTarget?.route_id || "");
  const [boatType, setBoatType] = useState<"Bangka" | "Speedboat">(
    (editTarget?.boat_type as "Bangka" | "Speedboat") || "Bangka"
  );
  const [isPrivate, setIsPrivate] = useState(editTarget?.is_private ?? false);
  const [saving, setSaving] = useState(false);

  // 名單: 從 editTarget 還原, 或預設帶入所有 bookings 的 guests
  type Entry = { key: string; name: string; age: number | null; gender: "M" | "F" | null; source_booking_id: string | null; included: boolean };
  const normGender = (v: string | null): "M" | "F" | null => v === "M" || v === "F" ? v : null;
  const [entries, setEntries] = useState<Entry[]>(() => {
    if (editTarget) {
      return editTarget.guests.map((g, i) => ({
        key: `e-${i}`,
        name: g.name,
        age: g.age,
        gender: g.gender,
        source_booking_id: g.source_booking_id ?? null,
        included: true,
      }));
    }
    // 新增模式: 預設帶入所有 bookings 的 guests
    const init: Entry[] = [];
    for (const b of bookings) {
      for (const g of b.guests) {
        init.push({
          key: `auto-${g.id}`,
          name: g.name_en,
          age: g.age,
          gender: normGender(g.gender),
          source_booking_id: b.id,
          included: true,
        });
      }
    }
    return init;
  });

  const [newName, setNewName] = useState("");
  const [newAge, setNewAge] = useState("");
  const [newGender, setNewGender] = useState<"M" | "F" | "">("");
  const includedCount = entries.filter((e) => e.included).length;

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/htt/master-data");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(data.error || "Failed to load HTT data");
        return;
      }
      setRoutes(data.routes || []);
      setLockedDates(new Set(data.locked_dates || []));
    })();
  }, []);

  function handleRouteChange(rid: string | null) {
    if (!rid) return;
    setRouteId(rid);
    const r = routes?.find((x) => x.id === rid);
    if (r) {
      if (r.default_boat_type === "Bangka" || r.default_boat_type === "Speedboat") setBoatType(r.default_boat_type);
      setIsPrivate(!!r.default_is_private);
    }
  }

  function toggleEntry(key: string) {
    setEntries((p) => p.map((e) => e.key === key ? { ...e, included: !e.included } : e));
  }
  function deleteEntry(key: string) {
    setEntries((p) => p.filter((e) => e.key !== key));
  }
  function addEntry() {
    const n = newName.trim();
    if (!n) return;
    if (!newAge || !newGender) {
      toast.error("Manual entries require age and gender");
      return;
    }
    const ageNum = parseInt(newAge, 10);
    if (isNaN(ageNum) || ageNum < 0 || ageNum > 120) {
      toast.error("Invalid age");
      return;
    }
    setEntries((prev) => [
      ...prev,
      { key: `m-${Date.now()}`, name: n, age: ageNum, gender: newGender, source_booking_id: null, included: true },
    ]);
    setNewName(""); setNewAge(""); setNewGender("");
  }

  function validate(): string | null {
    if (!routeId) return "Please select a route";
    if (!tourDate) return "Please select a tour date";
    if (tourDate < group.start_date || tourDate > group.end_date) {
      return `Tour date must be within group range ${group.start_date} ~ ${group.end_date}`;
    }
    if (lockedDates.has(tourDate)) return `${tourDate} is HTT locked`;
    if (!tourTime || !/^\d{2}:\d{2}$/.test(tourTime)) return "Invalid time";
    if (includedCount === 0) return "At least 1 guest required";
    return null;
  }

  async function handleSave() {
    const err = validate();
    if (err) { toast.error(err); return; }
    const finalGuests = entries
      .filter((e) => e.included)
      .map((e) => ({ name: e.name, age: e.age, gender: e.gender, source_booking_id: e.source_booking_id }));
    const routeName = routes?.find((r) => r.id === routeId)?.name || null;

    setSaving(true);
    const url = isEdit ? `/api/htt/pushes/${editTarget!.id}` : "/api/htt/pushes";
    const method = isEdit ? "PATCH" : "POST";
    const body = isEdit
      ? { tour_date: tourDate, tour_time: tourTime, route_id: routeId, route_name: routeName, boat_type: boatType, is_private: isPrivate, guests: finalGuests }
      : { group_id: group.id, tour_date: tourDate, tour_time: tourTime, route_id: routeId, route_name: routeName, boat_type: boatType, is_private: isPrivate, guests: finalGuests };

    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setSaving(false);
    const r = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(r.error || "Save failed"); return; }
    toast.success(isEdit ? "Draft updated" : "Draft created — review then push to HTT");
    onSaved();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-[560px] max-h-[85vh] overflow-hidden flex flex-col p-0 gap-0">
        <DialogHeader className="px-6 pt-6 pb-3 border-b border-[#f3f4f6] shrink-0">
          <DialogTitle>{isEdit ? "Edit HTT Tour Draft (Group)" : "New HTT Tour Draft (Group)"}</DialogTitle>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-3">
          {loadError ? (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="text-xs">{loadError}</div>
            </div>
          ) : !routes ? (
            <p className="text-sm text-[#9ca3af]">Loading…</p>
          ) : (
            <div className="space-y-4 py-2">
              <div className="rounded-md bg-[#f9fafb] px-3 py-2 text-xs text-[#6b7280]">
                Group {group.group_number} · {group.start_date} ~ {group.end_date}
              </div>

              <div className="space-y-2">
                <Label>Tour Date</Label>
                <DatePicker value={tourDate} onChange={setTourDate} />
                {tourDate && (tourDate < group.start_date || tourDate > group.end_date) && (
                  <p className="text-xs text-red-600">Out of group range</p>
                )}
                {tourDate && lockedDates.has(tourDate) && (
                  <p className="text-xs text-red-600">{tourDate} is HTT locked</p>
                )}
              </div>

              <div className="space-y-2">
                <Label>Tour Time (HH:MM)</Label>
                <Input type="time" value={tourTime} onChange={(e) => setTourTime(e.target.value)} />
              </div>

              <div className="space-y-2">
                <Label>Route</Label>
                <Select value={routeId} onValueChange={handleRouteChange}>
                  <SelectTrigger>
                    <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                      {routeId ? routes.find((r) => r.id === routeId)?.name || "" : <span className="text-muted-foreground">Select route</span>}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {[...routes].sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
                      <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Boat Type</Label>
                  <Select value={boatType} onValueChange={(v) => v && setBoatType(v as "Bangka" | "Speedboat")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Bangka">Bangka</SelectItem>
                      <SelectItem value="Speedboat">Speedboat</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Private</Label>
                  <div className="flex h-9 items-center">
                    <Switch checked={isPrivate} onCheckedChange={setIsPrivate} />
                    <span className="ml-2 text-sm text-[#6b7280]">{isPrivate ? "Private" : "Group"}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Guests ({includedCount})</Label>
                <div className="rounded-md border border-[#e5e7eb] divide-y divide-[#f3f4f6] max-h-56 overflow-y-auto">
                  {entries.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-[#9ca3af]">No guests yet</div>
                  ) : (
                    entries.map((e) => {
                      const sourceBk = e.source_booking_id ? bookings.find((b) => b.id === e.source_booking_id) : null;
                      const missing = e.age === null || e.gender === null;
                      return (
                        <div key={e.key} className={`flex items-center gap-2 px-3 py-2 text-sm ${e.included ? "" : "opacity-50 line-through"}`}>
                          <input type="checkbox" checked={e.included} onChange={() => toggleEntry(e.key)} className="h-4 w-4 shrink-0" />
                          <span className="flex-1 truncate">{e.name}</span>
                          <span className={`text-[10px] font-mono ${missing ? "text-red-500" : "text-[#9ca3af]"}`}>
                            {e.age !== null ? `${e.age}yr` : "?yr"} · {e.gender || "?"}
                          </span>
                          {sourceBk ? (
                            <Badge className="bg-[#eef2f7] text-[#6b7280] text-[10px] font-mono">{sourceBk.booking_number}</Badge>
                          ) : (
                            <Badge className="bg-amber-100 text-amber-700 text-[10px]">Manual</Badge>
                          )}
                          <button type="button" onClick={() => deleteEntry(e.key)} className="rounded p-1 text-[#9ca3af] hover:bg-[#f3f4f6] hover:text-red-600">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="rounded-md border border-dashed border-[#e5e7eb] p-2 space-y-2">
                  <p className="text-[11px] text-[#9ca3af]">Add guide / helper (HTT requires age and gender)</p>
                  <div className="flex items-center gap-2">
                    <Input placeholder="Name" value={newName} onChange={(ev) => setNewName(ev.target.value)} className="flex-1" />
                    <Input type="number" placeholder="Age" value={newAge} onChange={(ev) => setNewAge(ev.target.value)} className="w-20" />
                    <Select value={newGender} onValueChange={(v) => v && setNewGender(v as "M" | "F")}>
                      <SelectTrigger className="w-20"><SelectValue placeholder="Gender" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="M">Male</SelectItem>
                        <SelectItem value="F">Female</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button type="button" variant="outline" onClick={addEntry} disabled={!newName.trim() || !newAge || !newGender}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#f3f4f6] shrink-0 bg-white rounded-b-xl">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !routes || !!loadError}>
            {saving ? "Saving…" : isEdit ? "Update Draft" : "Save Draft"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
