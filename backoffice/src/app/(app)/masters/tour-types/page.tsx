"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Trash2, Pencil, GripVertical } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { toast } from "sonner";

interface TourType {
  id: string;
  code: string;
  name: string;
  description: string | null;
  duration_days: number | null;
  duration_nights: number | null;
  active: boolean;
}

interface ServiceItem {
  id: string;
  code: string;
  name: string;
  unit_type: string;
  category: string | null;
  subcategory: string | null;
}

interface TemplateRow {
  id: string;
  service_item_id: string;
  day_number: number | null;
  quantity_ratio: number;
  sort_order: number;
  service_items: ServiceItem | null;
}

export default function TourTypesPage() {
  const supabase = createClient();
  const [rows, setRows] = useState<TourType[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<TourType> | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TourType | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Template state
  const [serviceItems, setServiceItems] = useState<ServiceItem[]>([]);
  const [templateRows, setTemplateRows] = useState<TemplateRow[]>([]);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [editingTemplateDay, setEditingTemplateDay] = useState("");
  const [editingTemplateQty, setEditingTemplateQty] = useState("");
  const [newRow, setNewRow] = useState({
    service_item_id: "",
    day_number: "",
    quantity_ratio: "1",
    sort_order: "0",
  });
  const dragItem = useRef<string | null>(null);
  const dragOverItem = useRef<string | null>(null);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("tour_types")
      .select("*")
      .order("code", { ascending: true });
    if (error) toast.error("Failed to load data");
    else setRows(((data as TourType[]) || []).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })));
    setLoading(false);
  }, []);

  const fetchTemplates = useCallback(async (tourTypeId: string) => {
    setTemplateLoading(true);
    const { data, error } = await supabase
      .from("tour_type_templates")
      .select("*, service_items(id, code, name, unit_type, category)")
      .eq("tour_type_id", tourTypeId)
      .order("sort_order")
      .order("day_number");
    if (error) toast.error(error.message);
    else setTemplateRows((data as TemplateRow[]) || []);
    setTemplateLoading(false);
  }, []);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  useEffect(() => {
    supabase
      .from("service_items")
      .select("id, code, name, unit_type, category, subcategory")
      .eq("active", true)
      .order("category").order("code")
      .then(({ data }) => setServiceItems(data || []));
  }, []);

  function openNew() {
    setEditing({ active: true });
    setTemplateRows([]);
    setDialogOpen(true);
  }

  function openEdit(row: TourType) {
    setEditing({ ...row });
    setNewRow({ service_item_id: "", day_number: "", quantity_ratio: "1", sort_order: "0" });
    fetchTemplates(row.id);
    setDialogOpen(true);
  }

  async function handleSave() {
    if (!editing) return;
    setSaving(true);
    const { id, ...payload } = editing as any;
    let error;
    if (id) {
      ({ error } = await supabase.from("tour_types").update(payload).eq("id", id));
    } else {
      ({ error } = await supabase.from("tour_types").insert(payload));
    }
    if (error) toast.error(error.message);
    else {
      toast.success(id ? "Updated" : "Created");
      setDialogOpen(false);
      fetchRows();
    }
    setSaving(false);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from("tour_types").delete().eq("id", deleteTarget.id);
    if (error) toast.error(error.message);
    else {
      toast.success("Deleted");
      setDeleteTarget(null);
      fetchRows();
    }
    setDeleting(false);
  }

  async function handleToggleActive(row: TourType) {
    const { error } = await supabase
      .from("tour_types")
      .update({ active: !row.active })
      .eq("id", row.id);
    if (error) toast.error(error.message);
    else fetchRows();
  }

  async function addTemplate() {
    if (!editing?.id || !newRow.service_item_id) {
      toast.error("Select a service item");
      return;
    }
    const { error } = await supabase.from("tour_type_templates").insert({
      tour_type_id: editing.id,
      service_item_id: newRow.service_item_id,
      day_number: newRow.day_number ? parseInt(newRow.day_number) : null,
      quantity_ratio: parseFloat(newRow.quantity_ratio) || 1,
      sort_order: parseInt(newRow.sort_order) || 0,
    });
    if (error) toast.error(error.message);
    else {
      setNewRow({ service_item_id: "", day_number: "", quantity_ratio: "1", sort_order: "0" });
      fetchTemplates(editing.id);
    }
  }

  async function applyTemplateToBookings() {
    if (!editing?.id) return;
    if (!confirm(`Apply current templates to ALL existing bookings with this tour type?\n\nThis will replace template items (is_template_item = true) in those bookings. Custom items will not be affected.`)) return;

    // Fetch all bookings with this tour type
    const { data: bookings } = await supabase
      .from("bookings").select("id, start_date").eq("tour_type_id", editing.id);
    if (!bookings || bookings.length === 0) { toast.info("No bookings found for this tour type"); return; }

    // Fetch current templates
    const { data: templates } = await supabase
      .from("tour_type_templates")
      .select("*, service_items(id, unit_type)")
      .eq("tour_type_id", editing.id)
      .order("sort_order").order("day_number");
    if (!templates || templates.length === 0) { toast.error("No templates defined"); return; }

    let updated = 0;
    for (const booking of bookings) {
      // Fetch guest count
      const { data: guests } = await supabase
        .from("guests").select("id").eq("booking_id", booking.id).eq("is_cancelled", false);
      const paxCount = guests?.length || 1;

      // Delete existing template items
      await supabase.from("order_items").delete()
        .eq("booking_id", booking.id).eq("is_template_item", true);

      // Re-insert from template
      const [sy, sm, sd] = booking.start_date.split("-").map(Number);
      const rows = templates.map((t: any) => {
        const itemDate = new Date(sy, sm - 1, sd);
        if (t.day_number) itemDate.setDate(itemDate.getDate() + t.day_number - 1);
        const dateStr = itemDate.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
        const qty = t.service_items?.unit_type === "pax" ? t.quantity_ratio * paxCount : t.quantity_ratio;
        return { booking_id: booking.id, service_item_id: t.service_item_id, service_date: dateStr, quantity: qty, unit_price: 0, total_price: 0, is_template_item: true };
      });
      await supabase.from("order_items").insert(rows);
      updated++;
    }
    toast.success(`Updated ${updated} bookings`);
  }

  async function deleteTemplate(id: string) {
    if (!window.confirm("確定刪除這筆 template？")) return;
    const { error } = await supabase.from("tour_type_templates").delete().eq("id", id);
    if (error) toast.error(error.message);
    else if (editing?.id) fetchTemplates(editing.id);
  }

  async function moveItem(id: string, direction: "up" | "down") {
    const idx = templateRows.findIndex(r => r.id === id);
    if (idx === -1) return;
    const newIdx = direction === "up" ? idx - 1 : idx + 1;
    if (newIdx < 0 || newIdx >= templateRows.length) return;
    const reordered = [...templateRows];
    [reordered[idx], reordered[newIdx]] = [reordered[newIdx], reordered[idx]];
    setTemplateRows(reordered);
    await Promise.all(reordered.map((r, i) =>
      supabase.from("tour_type_templates").update({ sort_order: i }).eq("id", r.id)
    ));
  }

  async function handleDrop(targetId: string) {
    const sourceId = dragItem.current;
    if (!sourceId || !targetId || sourceId === targetId) {
      dragItem.current = null;
      return;
    }
    const fromIdx = templateRows.findIndex(r => r.id === sourceId);
    const toIdx = templateRows.findIndex(r => r.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const reordered = [...templateRows];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    dragItem.current = null;
    dragOverItem.current = null;
    setTemplateRows(reordered);
    await Promise.all(reordered.map((r, i) =>
      supabase.from("tour_type_templates").update({ sort_order: i }).eq("id", r.id)
    ));
  }

  const isEditing = !!(editing as any)?.id;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-[#111827]">Tour Types</h1>
        <button
          onClick={openNew}
          className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
        >
          + Add New
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="w-[120px]">Status</TableHead>
              <TableHead className="w-[80px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">Loading...</TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">No records found</TableCell>
              </TableRow>
            ) : rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{row.code}</TableCell>
                <TableCell>{row.name}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {row.duration_days ? `${row.duration_days}D ${row.duration_nights ?? ""}N` : "-"}
                </TableCell>
                <TableCell className="text-muted-foreground">{row.description || "-"}</TableCell>
                <TableCell>
                  <Badge
                    variant={row.active ? "default" : "secondary"}
                    className="cursor-pointer"
                    onClick={() => handleToggleActive(row)}
                  >
                    {row.active ? "Active" : "Inactive"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(row)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost" size="sm"
                      className="text-red-400 hover:text-red-600 hover:bg-red-50"
                      onClick={() => setDeleteTarget(row)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Edit / New Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:!max-w-2xl" style={{ maxWidth: "672px", width: "calc(100vw - 2rem)" }}>
          <DialogHeader>
            <DialogTitle>{isEditing ? "Edit Tour Type" : "New Tour Type"}</DialogTitle>
          </DialogHeader>

          {editing && (
            <div className="space-y-4 py-1 pr-1" style={{ maxHeight: "60vh", overflowY: "auto" }}>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Code</Label>
                  <Input
                    value={editing.code || ""}
                    onChange={(e) => setEditing((p) => p ? { ...p, code: e.target.value } : p)}
                    placeholder="e.g. CLASSIC"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Name</Label>
                  <Input
                    value={editing.name || ""}
                    onChange={(e) => setEditing((p) => p ? { ...p, name: e.target.value } : p)}
                    placeholder="e.g. Classic Tour"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Duration (Days)</Label>
                  <Input
                    type="number" min={1}
                    value={editing.duration_days ?? ""}
                    placeholder="e.g. 3"
                    onChange={(e) => setEditing((p) => p ? { ...p, duration_days: e.target.value ? parseInt(e.target.value) : null } : p)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Duration (Nights)</Label>
                  <Input
                    type="number" min={0}
                    value={editing.duration_nights ?? ""}
                    placeholder="e.g. 2"
                    onChange={(e) => setEditing((p) => p ? { ...p, duration_nights: e.target.value ? parseInt(e.target.value) : null } : p)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Description</Label>
                <Textarea
                  value={editing.description || ""}
                  onChange={(e) => setEditing((p) => p ? { ...p, description: e.target.value } : p)}
                  rows={2}
                />
              </div>

              {/* Templates section — only when editing existing */}
              {isEditing && (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm font-semibold">Service Templates</Label>
                      {templateLoading && <span className="text-xs text-muted-foreground">Loading...</span>}
                    </div>
                    <div className="flex items-center gap-2">
                    {templateRows.length === 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">Copy from:</span>
                        <select
                          className="h-7 rounded-md border border-[#e5e7eb] bg-white px-2 text-xs text-[#374151] focus:outline-none"
                          defaultValue=""
                          onChange={async (e) => {
                            const sourceId = e.target.value;
                            if (!sourceId || !editing?.id) return;
                            const { data: sourceTpls } = await supabase
                              .from("tour_type_templates")
                              .select("service_item_id, day_number, quantity_ratio, sort_order")
                              .eq("tour_type_id", sourceId)
                              .order("sort_order").order("day_number");
                            if (!sourceTpls || sourceTpls.length === 0) { toast.info("No templates in source"); return; }
                            const rows = sourceTpls.map((t: any) => ({ ...t, tour_type_id: editing.id }));
                            const { error } = await supabase.from("tour_type_templates").upsert(rows, { onConflict: "tour_type_id,service_item_id,day_number", ignoreDuplicates: true });
                            if (error) toast.error(error.message);
                            else { toast.success(`Copied ${rows.length} templates`); fetchTemplates(editing.id!); }
                            e.target.value = "";
                          }}
                        >
                          <option value="">Select tour type...</option>
                          {rows.filter(r => r.id !== editing?.id).map(r => (
                            <option key={r.id} value={r.id}>{r.code} - {r.name}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    {templateRows.length > 0 && (
                      <button
                        type="button"
                        onClick={applyTemplateToBookings}
                        className="rounded-md border border-[#74a2b4] px-3 py-1 text-xs font-medium text-[#74a2b4] hover:bg-[#74a2b4]/10"
                      >
                        ↓ Apply to existing bookings
                      </button>
                    )}
                    </div>
                  </div>

                  {/* Grouped by Day */}
                  <div className="rounded-md border divide-y">
                    {templateRows.length === 0 && (
                      <p className="py-4 text-center text-xs text-muted-foreground">No items yet</p>
                    )}
                    {(() => {
                      const groups: Record<string, TemplateRow[]> = {};
                      templateRows.forEach(r => {
                        const startDay = r.day_number;
                        const isMultiDay = r.service_items?.unit_type === "day" && startDay != null && r.quantity_ratio > 1;
                        if (isMultiDay) {
                          for (let d = startDay!; d < startDay! + r.quantity_ratio; d++) {
                            const key = String(d);
                            if (!groups[key]) groups[key] = [];
                            if (!groups[key].find(x => x.id === r.id)) groups[key].push(r);
                          }
                        } else {
                          const key = startDay != null ? String(startDay) : "none";
                          if (!groups[key]) groups[key] = [];
                          groups[key].push(r);
                        }
                      });
                      return Object.entries(groups)
                        .sort(([a], [b]) => {
                          if (a === "none") return 1;
                          if (b === "none") return -1;
                          return Number(a) - Number(b);
                        })
                        .map(([dayKey, rows]) => {
                          const sorted = [...rows].sort((a, b) => {
                            const aIsCont = a.day_number !== Number(dayKey);
                            const bIsCont = b.day_number !== Number(dayKey);
                            if (aIsCont !== bIsCont) return aIsCont ? 1 : -1;
                            return a.sort_order - b.sort_order;
                          });
                          return (
                            <div key={dayKey}>
                              <div className="bg-muted/40 px-3 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                                {dayKey === "none" ? "No Day" : `Day ${dayKey}`}
                              </div>
                              {sorted.map((r) => {
                                const isCont = r.day_number != null && Number(dayKey) !== r.day_number;
                                if (isCont) {
                                  return (
                                    <div key={r.id + dayKey} className="flex items-center gap-2 px-3 py-2 text-muted-foreground">
                                      <span className="flex-1 text-sm">
                                        {r.service_items?.name}
                                        <span className="ml-1.5 text-xs">({r.service_items?.unit_type})</span>
                                        <span className="ml-1.5 text-xs">(cont.)</span>
                                      </span>
                                    </div>
                                  );
                                }
                                const isEditingThis = editingTemplateId === r.id;
                                return (
                                  <div key={r.id}
                                    draggable
                                    onDragStart={() => { dragItem.current = r.id; }}
                                    onDragEnter={() => { dragOverItem.current = r.id; }}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={() => handleDrop(dragOverItem.current!)}
                                    onDragEnd={() => handleDrop(dragOverItem.current!)}
                                    className="flex items-center gap-2 px-3 py-2 hover:bg-muted/20 group cursor-grab active:cursor-grabbing active:bg-blue-50/50">
                                    <GripVertical className="h-3.5 w-3.5 shrink-0 text-[#d1d5db] group-hover:text-[#9ca3af]" />
                                    <span className="flex-1 text-sm">
                                      {r.service_items?.category && (
                                        <span className="mr-1.5 text-[10px] font-medium uppercase tracking-wide text-[#9ca3af]">{r.service_items.category} ·</span>
                                      )}
                                      {r.service_items?.name}
                                      <span className="ml-1.5 text-xs text-muted-foreground">({r.service_items?.unit_type})</span>
                                      {r.service_items?.unit_type === "day" && r.quantity_ratio > 1 && (
                                        <span className="ml-1.5 text-xs text-[#74a2b4]">Day {r.day_number}–{r.day_number! + r.quantity_ratio - 1}</span>
                                      )}
                                    </span>
                                    {isEditingThis ? (
                                      <div className="flex items-center gap-1">
                                        <span className="text-xs text-muted-foreground">Day</span>
                                        <Input type="number" min={1} className="h-6 w-12 text-xs px-1" value={editingTemplateDay}
                                          onChange={(e) => setEditingTemplateDay(e.target.value)} />
                                        <span className="text-xs text-muted-foreground">Qty</span>
                                        <Input type="number" min={1} step={1} className="h-6 w-12 text-xs px-1" value={editingTemplateQty}
                                          onChange={(e) => setEditingTemplateQty(e.target.value)} />
                                        <Button size="sm" className="h-6 px-2 text-xs" onClick={async () => {
                                          await supabase.from("tour_type_templates").update({
                                            day_number: editingTemplateDay ? parseInt(editingTemplateDay) : null,
                                            quantity_ratio: parseFloat(editingTemplateQty) || 1,
                                          }).eq("id", r.id);
                                          setEditingTemplateId(null);
                                          if (editing?.id) fetchTemplates(editing.id);
                                        }}>Save</Button>
                                        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setEditingTemplateId(null)}>✕</Button>
                                      </div>
                                    ) : (
                                      <Button variant="ghost" size="sm"
                                        className="h-6 w-6 p-0 text-[#9ca3af] hover:text-[#374151] opacity-0 group-hover:opacity-100"
                                        onClick={() => { setEditingTemplateId(r.id); setEditingTemplateDay(String(r.day_number ?? "")); setEditingTemplateQty(String(r.quantity_ratio)); }}
                                      >
                                        <Pencil className="h-3 w-3" />
                                      </Button>
                                    )}
                                    {!isEditingThis && (
                                      <Button variant="ghost" size="sm"
                                        className="h-6 w-6 p-0 text-red-400 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100"
                                        onClick={() => deleteTemplate(r.id)}
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </Button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        });
                    })()}
                  </div>

                  {/* Add new item */}
                  <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
                    <Select
                      value={newRow.service_item_id || undefined}
                      onValueChange={(v) => setNewRow((p) => ({ ...p, service_item_id: v ?? "" }))}
                    >
                      <SelectTrigger className="h-7 text-xs flex-1">
                        <span data-slot="select-value" className="flex flex-1 text-left text-xs">
                          {newRow.service_item_id && serviceItems.length > 0
                            ? (() => { const s = serviceItems.find(x => x.id === newRow.service_item_id); return s ? s.name : null; })()
                            : <span className="text-muted-foreground">{serviceItems.length > 0 ? "Select service..." : "Loading..."}</span>}
                        </span>
                      </SelectTrigger>
                      <SelectContent className="w-[320px]">
                        {Object.entries(
                          serviceItems.reduce((acc, s) => {
                            const cat = s.category || "Other";
                            if (!acc[cat]) acc[cat] = [];
                            acc[cat].push(s);
                            return acc;
                          }, {} as Record<string, typeof serviceItems>)
                        ).sort(([a], [b]) => a.localeCompare(b)).map(([cat, items]) => (
                          <div key={cat}>
                            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground bg-muted/50">{cat}</div>
                            {items.map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name} <span className="text-muted-foreground">({s.unit_type})</span>
                              </SelectItem>
                            ))}
                          </div>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-muted-foreground">Day</span>
                      <Input
                        type="number" min={1} placeholder="-"
                        className="h-7 text-xs w-12"
                        value={newRow.day_number}
                        onChange={(e) => setNewRow((p) => ({ ...p, day_number: e.target.value }))}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-muted-foreground">Qty</span>
                      <Input
                        type="number" step="1" min={1}
                        className="h-7 text-xs w-14"
                        value={newRow.quantity_ratio}
                        onChange={(e) => setNewRow((p) => ({ ...p, quantity_ratio: e.target.value }))}
                      />
                    </div>
                    <Button size="sm" className="h-7 text-xs px-3" onClick={addTemplate}>Add</Button>
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Delete Tour Type?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">This action cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
