"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { CheckCircle2, XCircle, RefreshCw, Plus, Trash2, Download } from "lucide-react";

interface HotelProperty {
  id: string;
  code: string;
  name: string;
  cloudbeds_property_id: string | null;
  cloudbeds_rate_plan_name: string | null;
  contract_discount: number;
  is_active: boolean;
  display_order: number;
  notes: string | null;
}

interface HotelRoomType {
  id: string;
  property_id: string;
  code: string;
  name: string;
  cloudbeds_room_type_id: string | null;
  ccy: "PHP" | "TWD";
  fallback_price: number;
  pax_per_room: number;
  legacy_item_id: string | null;
  is_active: boolean;
  display_order: number;
}

interface CloudbedsHotel {
  propertyID: string;
  propertyName: string;
}

interface CloudbedsRoomType {
  roomTypeID: string;
  roomTypeName: string;
  maxGuests?: number;
}

interface CloudbedsRatePlan {
  ratePlanID: string;
  ratePlanNamePublic: string;
  ratePlanNamePrivate?: string;
}

// 把人類友善的飯店/房型名稱轉成 code (a-z 0-9 _ 開頭/結尾不留 _)
function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50) || "x";
}

export default function HotelsPage() {
  const supabase = createClient();
  const [hotels, setHotels] = useState<HotelProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<HotelProperty | null>(null);
  const [cbConfigured, setCbConfigured] = useState<boolean | null>(null);
  const [importing, setImporting] = useState(false);

  const fetchHotels = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("hotel_properties")
      .select("*")
      .order("display_order", { ascending: true });
    if (error) {
      toast.error(`Load failed: ${error.message}`);
    } else {
      setHotels((data as HotelProperty[]) || []);
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchHotels();
    // 確認 Cloudbeds API key 有沒有設
    fetch("/api/cloudbeds?action=getConfig")
      .then(r => r.json())
      .then(d => setCbConfigured(d.configured))
      .catch(() => setCbConfigured(false));
  }, [fetchHotels]);

  // 從 Cloudbeds 一次匯入所有 property + 各 property 的 room types.
  // 已存在的 (cloudbeds_property_id 對得上) 跳過, 不重複.
  // 同步完房型後, 不合的 user 自己進編輯刪除.
  async function importFromCloudbeds() {
    if (importing) return;
    setImporting(true);
    try {
      // 1. 拉 Cloudbeds 全部 property
      const res = await fetch("/api/cloudbeds?action=listHotels");
      const cbHotels: { propertyID: string; propertyName: string }[] = await res.json();
      if (!Array.isArray(cbHotels) || cbHotels.length === 0) {
        toast.error("Cloudbeds 沒回傳資料 (確認 CLOUDBEDS_API_KEY)");
        return;
      }

      // 2. 撈本地現有 hotel_properties 的 code + cloudbeds_property_id, 用來去重
      const { data: existingHotels } = await supabase
        .from("hotel_properties")
        .select("id, code, cloudbeds_property_id, display_order");
      const existingCbIds = new Set(
        (existingHotels ?? [])
          .map((h: { cloudbeds_property_id: string | null }) => h.cloudbeds_property_id)
          .filter((x): x is string => !!x),
      );
      const existingCodes = new Set(
        (existingHotels ?? []).map((h: { code: string }) => h.code),
      );
      const maxOrder = (existingHotels ?? []).reduce(
        (m: number, h: { display_order: number }) => Math.max(m, h.display_order ?? 0),
        0,
      );

      // 3. 過濾掉已 import 過的
      const toImport = cbHotels.filter(h => !existingCbIds.has(h.propertyID));
      if (toImport.length === 0) {
        toast.info(`Cloudbeds ${cbHotels.length} 家飯店都已匯入過`);
        return;
      }

      // 4. 對每家新飯店: insert + 拉 room types + insert
      let hotelsAdded = 0;
      let roomsAdded = 0;
      let order = maxOrder;
      for (const h of toImport) {
        // 產唯一 code (slug 衝到就加 _2 _3 ...)
        let base = slugify(h.propertyName);
        let code = base;
        let suffix = 2;
        while (existingCodes.has(code)) {
          code = `${base}_${suffix++}`;
        }
        existingCodes.add(code);
        order++;

        const { data: inserted, error: hErr } = await supabase
          .from("hotel_properties")
          .insert({
            code,
            name: h.propertyName,
            cloudbeds_property_id: h.propertyID,
            contract_discount: 1.0,
            is_active: true,
            display_order: order,
          })
          .select("id")
          .single();
        if (hErr || !inserted) {
          toast.error(`新增失敗 ${h.propertyName}: ${hErr?.message ?? "unknown"}`);
          continue;
        }
        hotelsAdded++;

        // 抓 room types 一起 seed (失敗不擋, 留給 user 在編輯頁手動加)
        try {
          const rtRes = await fetch(`/api/cloudbeds?action=listRoomTypes&propertyID=${h.propertyID}`);
          const rooms: { roomTypeID: string; roomTypeName: string; maxGuests?: number }[] = await rtRes.json();
          if (Array.isArray(rooms) && rooms.length > 0) {
            const usedRoomCodes = new Set<string>();
            const roomRows = rooms.map((r, idx) => {
              let rcBase = slugify(r.roomTypeName);
              let rc = rcBase;
              let s = 2;
              while (usedRoomCodes.has(rc)) rc = `${rcBase}_${s++}`;
              usedRoomCodes.add(rc);
              return {
                property_id: inserted.id,
                code: rc,
                name: r.roomTypeName,
                cloudbeds_room_type_id: r.roomTypeID,
                pax_per_room: r.maxGuests || 2,
                ccy: "PHP",
                fallback_price: 0,
                is_active: true,
                display_order: idx + 1,
              };
            });
            const { error: rErr } = await supabase.from("hotel_room_types").insert(roomRows);
            if (!rErr) roomsAdded += roomRows.length;
          }
        } catch {
          // 房型 seed 失敗就算了
        }
      }

      toast.success(
        `匯入 ${hotelsAdded} 家飯店${roomsAdded > 0 ? `, ${roomsAdded} 個房型` : ""}`,
      );
      fetchHotels();
    } catch (e) {
      toast.error(`匯入失敗: ${(e as Error).message}`);
    } finally {
      setImporting(false);
    }
  }

  async function deleteHotel(h: HotelProperty) {
    if (!confirm(`刪除「${h.name}」? 連同它所有房型也會刪掉.`)) return;
    const { error } = await supabase.from("hotel_properties").delete().eq("id", h.id);
    if (error) toast.error(error.message);
    else {
      toast.success(`已刪除 ${h.name}`);
      fetchHotels();
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-3 p-4">
      <div className="flex items-baseline justify-between">
        <div>
          <h1 className="text-lg font-semibold">Hotels（住宿主檔）</h1>
          <p className="text-xs text-muted-foreground">
            設定每家飯店對應的 Cloudbeds property + 房型，客製報價會用即時牌價算成本。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {cbConfigured === false && (
            <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
              ⚠️ CLOUDBEDS_API_KEY 未設定，全部用 fallback price
            </Badge>
          )}
          {cbConfigured && (
            <Button
              size="sm"
              onClick={importFromCloudbeds}
              disabled={importing}
              className="h-8 text-xs"
            >
              {importing ? (
                <><RefreshCw className="mr-1 h-3.5 w-3.5 animate-spin" /> 匯入中…</>
              ) : (
                <><Download className="mr-1 h-3.5 w-3.5" /> 從 Cloudbeds 匯入</>
              )}
            </Button>
          )}
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-24">Code</TableHead>
            <TableHead>名稱</TableHead>
            <TableHead className="w-40">Cloudbeds Property</TableHead>
            <TableHead className="w-20 text-right">折扣</TableHead>
            <TableHead className="w-20 text-center">啟用</TableHead>
            <TableHead className="w-20"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && (
            <TableRow><TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">載入中…</TableCell></TableRow>
          )}
          {!loading && hotels.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                沒有飯店資料{cbConfigured ? "，點右上「從 Cloudbeds 匯入」" : "，先跑 migration 或設定 CLOUDBEDS_API_KEY"}
              </TableCell>
            </TableRow>
          )}
          {hotels.map(h => (
            <TableRow key={h.id} className="cursor-pointer hover:bg-muted/30" onClick={() => setEditing(h)}>
              <TableCell className="font-mono text-xs">{h.code}</TableCell>
              <TableCell className="font-medium">{h.name}</TableCell>
              <TableCell>
                {h.cloudbeds_property_id ? (
                  <span className="inline-flex items-center gap-1 text-xs">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    {h.cloudbeds_property_id}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <XCircle className="h-3.5 w-3.5 text-rose-500" />
                    未對應
                  </span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums text-xs">
                {(h.contract_discount * 100).toFixed(0)}%
              </TableCell>
              <TableCell className="text-center">
                {h.is_active ? "✓" : "—"}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); setEditing(h); }}>編輯</Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => { e.stopPropagation(); deleteHotel(h); }}
                    className="text-muted-foreground hover:text-rose-600"
                    title="刪除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {editing && (
        <HotelEditDialog
          hotel={editing}
          cbConfigured={cbConfigured ?? false}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); fetchHotels(); }}
        />
      )}
    </div>
  );
}

// ============================================================
// 編輯 dialog：飯店設定 + 房型 inline 編輯
// ============================================================
function HotelEditDialog({
  hotel,
  cbConfigured,
  onClose,
  onSaved,
}: {
  hotel: HotelProperty;
  cbConfigured: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const supabase = createClient();
  const [form, setForm] = useState<HotelProperty>(hotel);
  const [rooms, setRooms] = useState<HotelRoomType[]>([]);
  const [cbHotels, setCbHotels] = useState<CloudbedsHotel[] | null>(null);
  const [cbRoomTypes, setCbRoomTypes] = useState<CloudbedsRoomType[] | null>(null);
  const [cbRatePlans, setCbRatePlans] = useState<CloudbedsRatePlan[] | null>(null);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [loadingCbRT, setLoadingCbRT] = useState(false);
  const [loadingCbRP, setLoadingCbRP] = useState(false);
  const [saving, setSaving] = useState(false);

  // 載入房型
  useEffect(() => {
    (async () => {
      setLoadingRooms(true);
      const { data, error } = await supabase
        .from("hotel_room_types")
        .select("*")
        .eq("property_id", hotel.id)
        .order("display_order", { ascending: true });
      if (error) toast.error(`Load rooms: ${error.message}`);
      else setRooms((data as HotelRoomType[]) || []);
      setLoadingRooms(false);
    })();
  }, [hotel.id, supabase]);

  // 載入 Cloudbeds hotels（一次）
  useEffect(() => {
    if (!cbConfigured) return;
    fetch("/api/cloudbeds?action=listHotels")
      .then(r => r.json())
      .then(d => setCbHotels(Array.isArray(d) ? d : []))
      .catch(() => setCbHotels([]));
  }, [cbConfigured]);

  // 當 cloudbeds_property_id 改變 → 抓那個 property 的 room types + rate plans
  useEffect(() => {
    if (!cbConfigured || !form.cloudbeds_property_id) {
      setCbRoomTypes(null);
      setCbRatePlans(null);
      return;
    }
    setLoadingCbRT(true);
    fetch(`/api/cloudbeds?action=listRoomTypes&propertyID=${form.cloudbeds_property_id}`)
      .then(r => r.json())
      .then(d => setCbRoomTypes(Array.isArray(d) ? d : []))
      .catch(() => setCbRoomTypes([]))
      .finally(() => setLoadingCbRT(false));

    setLoadingCbRP(true);
    fetch(`/api/cloudbeds?action=listRatePlans&propertyID=${form.cloudbeds_property_id}`)
      .then(r => r.json())
      .then(d => setCbRatePlans(Array.isArray(d) ? d : []))
      .catch(() => setCbRatePlans([]))
      .finally(() => setLoadingCbRP(false));
  }, [cbConfigured, form.cloudbeds_property_id]);

  function updateRoom(idx: number, patch: Partial<HotelRoomType>) {
    setRooms(prev => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  function addRoom() {
    setRooms(prev => [
      ...prev,
      {
        id: `new-${Date.now()}`,
        property_id: hotel.id,
        code: "",
        name: "",
        cloudbeds_room_type_id: null,
        ccy: "PHP",
        fallback_price: 0,
        pax_per_room: 2,
        legacy_item_id: null,
        is_active: true,
        display_order: prev.length + 1,
      },
    ]);
  }

  async function deleteRoom(room: HotelRoomType) {
    if (room.id.startsWith("new-")) {
      setRooms(prev => prev.filter(r => r.id !== room.id));
      return;
    }
    if (!confirm(`刪除房型「${room.name}」？`)) return;
    const { error } = await supabase.from("hotel_room_types").delete().eq("id", room.id);
    if (error) toast.error(error.message);
    else setRooms(prev => prev.filter(r => r.id !== room.id));
  }

  async function save() {
    setSaving(true);
    try {
      // 1. 更新飯店主檔
      const { error: hErr } = await supabase
        .from("hotel_properties")
        .update({
          name: form.name,
          cloudbeds_property_id: form.cloudbeds_property_id || null,
          cloudbeds_rate_plan_name: form.cloudbeds_rate_plan_name || null,
          contract_discount: Number(form.contract_discount),
          is_active: form.is_active,
          notes: form.notes || null,
        })
        .eq("id", hotel.id);
      if (hErr) throw hErr;

      // 2. 房型：分新增 / 更新
      const toInsert = rooms
        .filter(r => r.id.startsWith("new-"))
        .map(r => ({
          property_id: hotel.id,
          code: r.code,
          name: r.name,
          cloudbeds_room_type_id: r.cloudbeds_room_type_id || null,
          ccy: r.ccy,
          fallback_price: Number(r.fallback_price),
          pax_per_room: Number(r.pax_per_room),
          is_active: r.is_active,
          display_order: r.display_order,
        }));
      const toUpdate = rooms.filter(r => !r.id.startsWith("new-"));

      if (toInsert.length > 0) {
        const { error: insErr } = await supabase.from("hotel_room_types").insert(toInsert);
        if (insErr) throw insErr;
      }
      for (const r of toUpdate) {
        const { error: upErr } = await supabase
          .from("hotel_room_types")
          .update({
            code: r.code,
            name: r.name,
            cloudbeds_room_type_id: r.cloudbeds_room_type_id || null,
            ccy: r.ccy,
            fallback_price: Number(r.fallback_price),
            pax_per_room: Number(r.pax_per_room),
            is_active: r.is_active,
            display_order: r.display_order,
          })
          .eq("id", r.id);
        if (upErr) throw upErr;
      }

      toast.success("已儲存");
      onSaved();
    } catch (e) {
      toast.error(`儲存失敗：${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:!max-w-[95vw] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>編輯飯店：{form.name}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* 飯店基本設定 */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">名稱</Label>
              <Input
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                className="h-8"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Code（內部代號）</Label>
              <Input value={form.code} disabled className="h-8 bg-muted" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Cloudbeds Property</Label>
              {!cbConfigured ? (
                <Input
                  placeholder="API key 未設，可手動填 propertyID"
                  value={form.cloudbeds_property_id || ""}
                  onChange={e => setForm({ ...form, cloudbeds_property_id: e.target.value })}
                  className="h-8"
                />
              ) : cbHotels === null ? (
                <div className="flex h-8 items-center gap-1 text-xs text-muted-foreground">
                  <RefreshCw className="h-3 w-3 animate-spin" /> 載入 Cloudbeds 飯店…
                </div>
              ) : (
                <Select
                  value={form.cloudbeds_property_id || "__none__"}
                  onValueChange={v => setForm({ ...form, cloudbeds_property_id: v === "__none__" ? null : v })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <span data-slot="select-value" className="flex flex-1 text-left text-xs">
                      {(() => {
                        if (!form.cloudbeds_property_id) return <span className="text-muted-foreground italic">（未對應）</span>;
                        const m = cbHotels.find(h => h.propertyID === form.cloudbeds_property_id);
                        return m ? m.propertyName : <span className="text-amber-600">未知 ID: {form.cloudbeds_property_id}</span>;
                      })()}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__" className="text-xs italic text-muted-foreground">
                      （未對應）
                    </SelectItem>
                    {cbHotels.map(h => (
                      <SelectItem key={h.propertyID} value={h.propertyID} className="text-xs">
                        {h.propertyName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="space-y-1">
              <Label className="text-xs" title="不設 = 用 Cloudbeds 的預設 plan; 設了 = 走指定通路 (e.g. El Nido Go)">
                Rate Plan（通路）
              </Label>
              {!cbConfigured || !form.cloudbeds_property_id ? (
                <Input
                  placeholder="先設 Cloudbeds property"
                  value={form.cloudbeds_rate_plan_name || ""}
                  onChange={e => setForm({ ...form, cloudbeds_rate_plan_name: e.target.value })}
                  className="h-8"
                />
              ) : loadingCbRP ? (
                <div className="flex h-8 items-center gap-1 text-xs text-muted-foreground">
                  <RefreshCw className="h-3 w-3 animate-spin" /> 載入 rate plan…
                </div>
              ) : (
                <Select
                  value={form.cloudbeds_rate_plan_name || "__default__"}
                  onValueChange={v => setForm({ ...form, cloudbeds_rate_plan_name: v === "__default__" ? null : v })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <span data-slot="select-value" className="flex flex-1 text-left text-xs">
                      {form.cloudbeds_rate_plan_name || <span className="text-muted-foreground italic">（預設 plan）</span>}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__default__" className="text-xs italic text-muted-foreground">
                      （預設 plan）
                    </SelectItem>
                    {/* 同名 rate plan 在後台可能拆成多個 ID, 用名字去重 */}
                    {Array.from(new Set((cbRatePlans || []).map(rp => rp.ratePlanNamePublic))).map(name => (
                      <SelectItem key={name} value={name} className="text-xs">
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">合約折扣（0-1，1.0 = 沒折扣）</Label>
              <Input
                type="number"
                step={0.01}
                min={0.01}
                max={1}
                value={form.contract_discount}
                onChange={e => setForm({ ...form, contract_discount: Number(e.target.value) })}
                className="h-8"
              />
            </div>
            <div className="col-span-2 space-y-1">
              <Label className="text-xs">備註</Label>
              <Input
                value={form.notes || ""}
                onChange={e => setForm({ ...form, notes: e.target.value })}
                placeholder="例：淡季限定 65 折"
                className="h-8"
              />
            </div>
          </div>

          {/* 房型清單 */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">房型（{rooms.length}）</h3>
              <Button size="sm" variant="outline" onClick={addRoom} className="h-7 text-xs">
                <Plus className="mr-1 h-3 w-3" /> 新增房型
              </Button>
            </div>

            {loadingRooms ? (
              <div className="py-4 text-center text-xs text-muted-foreground">載入中…</div>
            ) : rooms.length === 0 ? (
              <div className="py-4 text-center text-xs text-muted-foreground">這家飯店還沒有房型</div>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-medium w-32">Code</th>
                      <th className="px-2 py-1.5 text-left font-medium">房型名</th>
                      <th className="px-2 py-1.5 text-left font-medium w-56">Cloudbeds Room Type</th>
                      <th className="px-2 py-1.5 text-right font-medium w-32">Fallback (整房)</th>
                      <th className="px-2 py-1.5 text-center font-medium w-16">人/房</th>
                      <th className="px-2 py-1.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rooms.map((r, i) => (
                      <tr key={r.id} className="border-t">
                        <td className="px-2 py-1">
                          <Input
                            value={r.code}
                            onChange={e => updateRoom(i, { code: e.target.value })}
                            className="h-7 text-xs"
                          />
                        </td>
                        <td className="px-2 py-1">
                          <Input
                            value={r.name}
                            onChange={e => updateRoom(i, { name: e.target.value })}
                            className="h-7 text-xs"
                          />
                        </td>
                        <td className="px-2 py-1">
                          {!cbConfigured || !form.cloudbeds_property_id ? (
                            <Input
                              value={r.cloudbeds_room_type_id || ""}
                              onChange={e => updateRoom(i, { cloudbeds_room_type_id: e.target.value })}
                              className="h-7 text-xs"
                              placeholder="先設 property"
                            />
                          ) : loadingCbRT ? (
                            <div className="flex h-7 items-center gap-1 text-[10px] text-muted-foreground">
                              <RefreshCw className="h-3 w-3 animate-spin" /> 載入…
                            </div>
                          ) : (
                            <Select
                              value={r.cloudbeds_room_type_id || "__none__"}
                              onValueChange={v => updateRoom(i, { cloudbeds_room_type_id: v === "__none__" ? null : v })}
                            >
                              <SelectTrigger className="h-7 text-xs">
                                <span data-slot="select-value" className="flex flex-1 text-left text-xs">
                                  {(() => {
                                    if (!r.cloudbeds_room_type_id) return <span className="text-muted-foreground italic">（未對應）</span>;
                                    const m = (cbRoomTypes || []).find(rt => rt.roomTypeID === r.cloudbeds_room_type_id);
                                    return m ? m.roomTypeName : <span className="text-amber-600 truncate">未知: {r.cloudbeds_room_type_id}</span>;
                                  })()}
                                </span>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__" className="text-xs italic text-muted-foreground">
                                  （未對應）
                                </SelectItem>
                                {(cbRoomTypes || []).map(rt => (
                                  <SelectItem key={rt.roomTypeID} value={rt.roomTypeID} className="text-xs">
                                    {rt.roomTypeName}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </td>
                        <td className="px-2 py-1">
                          <Input
                            type="number"
                            value={r.fallback_price}
                            onChange={e => updateRoom(i, { fallback_price: Number(e.target.value) || 0 })}
                            className="h-7 text-xs text-right"
                          />
                        </td>
                        <td className="px-2 py-1">
                          <Input
                            type="number"
                            min={1}
                            value={r.pax_per_room}
                            onChange={e => updateRoom(i, { pax_per_room: Number(e.target.value) || 1 })}
                            className="h-7 text-xs text-center"
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => deleteRoom(r)}
                            className="h-7 w-7 p-0 text-muted-foreground hover:text-rose-600"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={save} disabled={saving} className="bg-[#74a2b4] hover:bg-[#5e8a9c]">
            {saving ? "儲存中…" : "儲存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
