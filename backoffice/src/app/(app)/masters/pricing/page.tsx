"use client";

import { useEffect, useState, useCallback } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { naturalSortByCode } from "@/lib/natural-sort";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface TourType {
  id: string;
  code: string;
  name: string;
}
interface ServiceItem {
  id: string;
  code: string;
  name: string;
}
interface PriceRow {
  id: string;
  service_item_id: string;
  tour_type_id: string;
  effective_from: string;
  effective_to: string;
  tier_unit: string;
  tier_min: number;
  tier_max: number | null;
  unit_price: number;
  currency: string;
  label: string | null;
  service_items: ServiceItem | null;
  tour_types: TourType | null;
}

const UNITS = [
  { value: "day", label: "Day" },
  { value: "pax", label: "Pax" },
  { value: "round", label: "Round" },
  { value: "room_night", label: "Room Night" },
];

// SOUL (S1..S10) 與 Day Tour 改用「售價矩陣」頁編輯, 不在逐列清單顯示
const MATRIX_DAY_CODES = new Set(["DAY-S", "DAY-PVT", "DAY-INLAND", "DAY-SCUDA"]);
function isMatrixManaged(code?: string | null): boolean {
  if (!code) return false;
  return /^S\d+$/.test(code) || MATRIX_DAY_CODES.has(code);
}

export default function PricingPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<PriceRow[]>([]);
  const [tourTypes, setTourTypes] = useState<TourType[]>([]);
  const [serviceItems, setServiceItems] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<PriceRow> | null>(null);
  const [saving, setSaving] = useState(false);

  // Filters
  const [filterTourType, setFilterTourType] = useState<string>("all");
  const [filterService, setFilterService] = useState<string>("all");

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [priceRes, ttRes, siRes] = await Promise.all([
      supabase
        .from("service_item_prices")
        .select("*, service_items(id, code, name), tour_types(id, code, name)")
        .order("effective_from", { ascending: false }),
      supabase.from("tour_types").select("id, code, name").eq("active", true).order("code"),
      supabase.from("service_items").select("id, code, name").eq("active", true).order("code"),
    ]);
    setRows((priceRes.data as PriceRow[]) || []);
    setTourTypes(naturalSortByCode(ttRes.data || []));
    setServiceItems(naturalSortByCode(siRes.data || []));
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const filtered = rows
    .filter((r) => {
      // SOUL (S1..S10) 與 Day Tour 改用「售價矩陣」編輯, 不在此清單顯示
      if (isMatrixManaged(r.tour_types?.code)) return false;
      if (filterTourType !== "all" && r.tour_type_id !== filterTourType) return false;
      if (filterService !== "all" && r.service_item_id !== filterService) return false;
      return true;
    })
    .sort((a, b) => {
      const codeA = a.tour_types?.code ?? "";
      const codeB = b.tour_types?.code ?? "";
      // Natural sort: S1, S2, ... S10 (not S1, S10, S2...)
      if (codeA !== codeB) return codeA.localeCompare(codeB, undefined, { numeric: true });
      // Then by season (effective_from ascending)
      if (a.effective_from !== b.effective_from) return a.effective_from < b.effective_from ? -1 : 1;
      // Then by pax count
      return (a.tier_min ?? 0) - (b.tier_min ?? 0);
    });

  function openNew() {
    setEditing({
      tier_unit: "pax",
      tier_min: 1,
      currency: "PHP",
    });
    setDialogOpen(true);
  }

  function openEdit(row: PriceRow) {
    setEditing({ ...row });
    setDialogOpen(true);
  }

  async function handleSave() {
    if (!editing) return;
    setSaving(true);
    const { id, service_items, tour_types, ...payload } = editing as any;
    let error;
    if (id) {
      ({ error } = await supabase
        .from("service_item_prices")
        .update(payload)
        .eq("id", id));
    } else {
      ({ error } = await supabase.from("service_item_prices").insert(payload));
    }
    if (error) toast.error(error.message);
    else {
      toast.success(id ? "Updated" : "Created");
      setDialogOpen(false);
      fetchData();
    }
    setSaving(false);
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this price tier?")) return;
    const { error } = await supabase
      .from("service_item_prices")
      .delete()
      .eq("id", id);
    if (error) toast.error(error.message);
    else fetchData();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Pricing</h1>
        <div className="flex gap-2">
          <a href="/masters/pricing/grid" className={buttonVariants({ variant: "outline" })}>
            售價矩陣
          </a>
          <Button onClick={openNew}>Add Price Tier</Button>
        </div>
      </div>

      <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        SOUL 系列與 Day Tour 的售價已改用{" "}
        <a href="/masters/pricing/grid" className="font-medium text-[#0e7490] hover:underline">售價矩陣</a>{" "}
        編輯,此清單只顯示其他項目(CLASSIC / OCEAN 等)。
      </div>

      <div className="flex gap-4">
        <Select value={filterTourType} onValueChange={(v) => setFilterTourType(v ?? "all")}>
          <SelectTrigger className="w-[200px]">
            <span data-slot="select-value" className="flex flex-1 text-left text-sm">
              {filterTourType === "all"
                ? "All Tour Types"
                : tourTypes.length > 0
                  ? (() => { const t = tourTypes.find((x) => x.id === filterTourType); return t ? `${t.code} - ${t.name}` : <span className="text-muted-foreground">Select...</span>; })()
                  : <span className="text-muted-foreground">Loading...</span>}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Tour Types</SelectItem>
            {tourTypes.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.code} - {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterService} onValueChange={(v) => setFilterService(v ?? "all")}>
          <SelectTrigger className="w-[200px]">
            <span data-slot="select-value" className="flex flex-1 text-left text-sm">
              {filterService === "all"
                ? "All Services"
                : serviceItems.length > 0
                  ? (() => { const s = serviceItems.find((x) => x.id === filterService); return s ? `${s.code} - ${s.name}` : <span className="text-muted-foreground">Select...</span>; })()
                  : <span className="text-muted-foreground">Loading...</span>}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Services</SelectItem>
            {serviceItems.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.code} - {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tour Type</TableHead>
              <TableHead>Service</TableHead>
              <TableHead>Label</TableHead>
              <TableHead>Effective Period</TableHead>
              <TableHead>Tier Unit</TableHead>
              <TableHead>Min</TableHead>
              <TableHead>Max</TableHead>
              <TableHead className="text-right">Unit Price</TableHead>
              <TableHead className="w-[100px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground">
                  Loading...
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground">
                  No price tiers found
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.tour_types?.code || "-"}</TableCell>
                  <TableCell>{r.service_items?.code || "-"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{r.label || "-"}</TableCell>
                  <TableCell>
                    {r.effective_from} ~ {r.effective_to}
                  </TableCell>
                  <TableCell>{UNITS.find((u) => u.value === r.tier_unit)?.label}</TableCell>
                  <TableCell>{r.tier_min}</TableCell>
                  <TableCell>{r.tier_max ?? "∞"}</TableCell>
                  <TableCell className="text-right">
                    {r.currency} {Number(r.unit_price).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(r)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-400 hover:text-red-600 hover:bg-red-50"
                        onClick={() => handleDelete(r.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {(editing as any)?.id ? "Edit Price Tier" : "New Price Tier"}
            </DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Tour Type</Label>
                  <Select
                    value={editing.tour_type_id || ""}
                    onValueChange={(v) =>
                      setEditing((p) => (p && v ? { ...p, tour_type_id: v } : p))
                    }
                  >
                    <SelectTrigger>
                      <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                        {editing.tour_type_id && tourTypes.length > 0
                          ? (() => { const t = tourTypes.find((x) => x.id === editing.tour_type_id); return t ? `${t.code} - ${t.name}` : null; })()
                          : <span className="text-muted-foreground">{tourTypes.length > 0 ? "Select..." : "Loading..."}</span>}
                      </span>
                    </SelectTrigger>
                    <SelectContent>
                      {tourTypes.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.code} - {t.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Service Item</Label>
                  <Select
                    value={editing.service_item_id || ""}
                    onValueChange={(v) =>
                      setEditing((p) => (p && v ? { ...p, service_item_id: v } : p))
                    }
                  >
                    <SelectTrigger>
                      <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                        {editing.service_item_id && serviceItems.length > 0
                          ? (() => { const s = serviceItems.find((x) => x.id === editing.service_item_id); return s ? `${s.code} - ${s.name}` : null; })()
                          : <span className="text-muted-foreground">{serviceItems.length > 0 ? "Select..." : "Loading..."}</span>}
                      </span>
                    </SelectTrigger>
                    <SelectContent>
                      {serviceItems.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.code} - {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Effective From</Label>
                  <Input
                    type="date"
                    value={editing.effective_from || ""}
                    onChange={(e) =>
                      setEditing((p) =>
                        p ? { ...p, effective_from: e.target.value } : p
                      )
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>Effective To</Label>
                  <Input
                    type="date"
                    value={editing.effective_to || ""}
                    onChange={(e) =>
                      setEditing((p) =>
                        p ? { ...p, effective_to: e.target.value } : p
                      )
                    }
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label>Tier Unit</Label>
                  <Select
                    value={editing.tier_unit || "pax"}
                    onValueChange={(v) =>
                      setEditing((p) => (p && v ? { ...p, tier_unit: v } : p))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UNITS.map((u) => (
                        <SelectItem key={u.value} value={u.value}>
                          {u.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Tier Min</Label>
                  <Input
                    type="number"
                    min={1}
                    value={editing.tier_min ?? 1}
                    onChange={(e) =>
                      setEditing((p) =>
                        p ? { ...p, tier_min: parseInt(e.target.value) || 1 } : p
                      )
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>Tier Max</Label>
                  <Input
                    type="number"
                    min={1}
                    placeholder="∞"
                    value={editing.tier_max ?? ""}
                    onChange={(e) =>
                      setEditing((p) =>
                        p
                          ? {
                              ...p,
                              tier_max: e.target.value
                                ? parseInt(e.target.value)
                                : null,
                            }
                          : p
                      )
                    }
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Unit Price</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={editing.unit_price ?? ""}
                    onChange={(e) =>
                      setEditing((p) =>
                        p
                          ? { ...p, unit_price: parseFloat(e.target.value) || 0 }
                          : p
                      )
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>Currency</Label>
                  <Input
                    value={editing.currency || "PHP"}
                    onChange={(e) =>
                      setEditing((p) =>
                        p ? { ...p, currency: e.target.value } : p
                      )
                    }
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Label (optional)</Label>
                <Input
                  placeholder="e.g. 基本 / 連假加價 / 春節加價"
                  value={editing.label || ""}
                  onChange={(e) =>
                    setEditing((p) =>
                      p ? { ...p, label: e.target.value || null } : p
                    )
                  }
                />
                <p className="text-xs text-muted-foreground">
                  同一 service × tour × pax tier 下, 多筆日期重疊的 row 會被加總 (例: 基本 + 連假加價 = 該日總價)
                </p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
