"use client";

import { useEffect, useState, useCallback } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { Trash2, Pencil, Plus, GripVertical, RefreshCw, AlertTriangle, Package } from "lucide-react";
import {
  DndContext, DragEndEvent, PointerSensor, useSensor, useSensors, closestCenter,
} from "@dnd-kit/core";
import {
  SortableContext, useSortable, verticalListSortingStrategy, arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ItineraryFile } from "@/components/booking/itinerary-file";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";

interface OrderItem {
  id: string;
  service_item_id: string;
  service_date: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  is_template_item: boolean;
  notes: string | null;
  sort_order: number | null;
  service_items: { code: string; name: string; color: string; unit_type: string; category: string | null } | null;
}

function SortableItemRow({ id, children, isFirst, dayNum, date, rowSpanCount }: {
  id: string;
  children: React.ReactNode;
  isFirst: boolean;
  dayNum: number | null;
  date: string;
  rowSpanCount: number;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    position: isDragging ? "relative" as const : undefined,
    zIndex: isDragging ? 10 : undefined,
  };
  return (
    <TableRow ref={setNodeRef} style={style}>
      <TableCell className="w-6 px-1 py-0 border-r border-[#f3f4f6]">
        <button {...attributes} {...listeners} className="cursor-grab p-1 text-[#d1d5db] hover:text-[#9ca3af] active:cursor-grabbing">
          <GripVertical className="h-3.5 w-3.5" />
        </button>
      </TableCell>
      {isFirst && (
        <TableCell rowSpan={rowSpanCount} className="border-r border-[#f3f4f6] align-top">
          {dayNum != null && <span className="block text-xs font-semibold text-[#374151]">Day {dayNum}</span>}
          <span className="block text-xs text-[#9ca3af]">{date}</span>
        </TableCell>
      )}
      {children}
    </TableRow>
  );
}

function NoteCell({ note }: { note: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const preview = note.length > 30 ? note.slice(0, 30) + "…" : note;

  function copy() {
    navigator.clipboard.writeText(note);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="relative inline-block">
      <button
        onClick={() => setOpen((o) => !o)}
        className="max-w-[160px] truncate text-left text-xs text-[#6b7280] hover:text-[#111827] underline decoration-dotted"
        title={note}
      >
        {preview}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-6 z-50 w-72 rounded-xl border border-[#e5e7eb] bg-white p-3 shadow-lg">
            <p className="whitespace-pre-wrap text-xs text-[#374151] leading-relaxed">{note}</p>
            <button
              onClick={copy}
              className="mt-2 rounded-md bg-[#f3f4f6] px-2.5 py-1 text-xs font-medium text-[#374151] hover:bg-[#e5e7eb]"
            >
              {copied ? "✓ Copied" : "Copy"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

interface ServiceItem {
  id: string;
  code: string;
  name: string;
  color: string;
  unit_type: string;
  category: string | null;
  subcategory: string | null;
  default_price?: number | null;
}

export function ItemsSection({ booking }: { booking: BookingData }) {
  const supabase = createClient();
  const [items, setItems] = useState<OrderItem[]>([]);
  const [serviceItems, setServiceItems] = useState<ServiceItem[]>([]);
  // totalPax: ALL guests on the booking, INCLUDING cancelled.
  // Cancelled guests stay in the billing basis; refunds are handled as folio adjustments.
  const [totalPax, setTotalPax] = useState<number | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<OrderItem> | null>(null);
  const [editEndDate, setEditEndDate] = useState(""); // for multi-day range (add only)
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [fetchDone, setFetchDone] = useState(false);
  const [templateLoaded, setTemplateLoaded] = useState(false);

  // For the add/edit dialog — selected service item
  const [selectedService, setSelectedService] = useState<ServiceItem | null>(null);
  const [serviceSearch, setServiceSearch] = useState("");

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const fetchItems = useCallback(async () => {
    // Try with sort_order first, fall back if column doesn't exist yet
    let { data, error } = await supabase
      .from("order_items")
      .select("*, service_items(code, name, color, unit_type, category)")
      .eq("booking_id", booking.id)
      .order("service_date")
      .order("sort_order")
      .order("created_at");
    if (error) {
      // sort_order column may not exist yet — fall back
      ({ data } = await supabase
        .from("order_items")
        .select("*, service_items(code, name, color, unit_type, category)")
        .eq("booking_id", booking.id)
        .order("service_date")
        .order("created_at"));
    }
    setItems((data as unknown as OrderItem[]) || []);
    setFetchDone(true);
  }, [booking.id]);

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeDate = items.find((i) => i.id === active.id)?.service_date;
    const overDate = items.find((i) => i.id === over.id)?.service_date;
    if (!activeDate || activeDate !== overDate) return;
    const dateItems = items.filter((i) => i.service_date === activeDate);
    const oldIdx = dateItems.findIndex((i) => i.id === active.id);
    const newIdx = dateItems.findIndex((i) => i.id === over.id);
    const reordered = arrayMove(dateItems, oldIdx, newIdx);
    setItems((prev) => {
      const others = prev.filter((i) => i.service_date !== activeDate);
      return [...others, ...reordered].sort((a, b) => a.service_date.localeCompare(b.service_date));
    });
    await Promise.all(reordered.map((item, idx) =>
      supabase.from("order_items").update({ sort_order: idx } as any).eq("id", item.id)
    ));
  }

  const [revenueTxCodeId, setRevenueTxCodeId] = useState<string | null>(null);

  useEffect(() => {
    fetchItems();
    supabase.from("service_items").select("id, code, name, color, unit_type, category, subcategory")
      .eq("active", true).order("category").order("subcategory").order("code")
      .then(({ data }) => setServiceItems(data || []));
    // Total pax: count ALL guests (cancelled stay in billing basis, see totalPax declaration)
    supabase.from("guests").select("id").eq("booking_id", booking.id)
      .then(({ data }) => setTotalPax(data?.length || 1));
    // Fetch default revenue transaction code
    supabase.from("transaction_codes").select("id").eq("type", "revenue").eq("active", true).order("code").limit(1)
      .then(({ data }) => setRevenueTxCodeId(data?.[0]?.id || null));
  }, [fetchItems, booking.id]);

  // Load template only after BOTH initial fetch + pax count are ready
  // (otherwise template items get qty=1 from stale closure when guests query is slower)
  useEffect(() => {
    if (fetchDone && totalPax !== null && !templateLoaded && items.length === 0 && booking.tour_type_id) {
      setTemplateLoaded(true);
      loadTemplate(totalPax);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchDone, items.length, totalPax]);

  async function loadTemplate(paxCount: number) {
    const { data: templates } = await supabase
      .from("tour_type_templates")
      .select("*, service_items(id, code, name, color, unit_type)")
      .eq("tour_type_id", booking.tour_type_id)
      .order("sort_order").order("day_number");

    if (!templates || templates.length === 0) return;
    const [sy, sm, sd] = booking.start_date.split("-").map(Number);
    const rows = templates.map((t: any) => {
      const itemDate = new Date(sy, sm - 1, sd);
      if (t.day_number) itemDate.setDate(itemDate.getDate() + t.day_number - 1);
      const dateStr = itemDate.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
      // pax items multiply by guest count; day items use ratio as-is
      const qty = t.service_items?.unit_type === "pax"
        ? t.quantity_ratio * paxCount
        : t.quantity_ratio;
      return {
        booking_id: booking.id,
        service_item_id: t.service_item_id,
        service_date: dateStr,
        quantity: qty,
        unit_price: 0,
        total_price: 0,
        is_template_item: true,
      };
    });

    // Lookup prices: SUM all matching rows (supports base + holiday surcharge etc.)
    // Tier filter uses paxCount so 2-pax-only and 3+-only tiers don't double up.
    for (const row of rows) {
      const { data: prices } = await supabase
        .from("service_item_prices").select("unit_price")
        .eq("service_item_id", row.service_item_id)
        .eq("tour_type_id", booking.tour_type_id)
        .lte("effective_from", row.service_date)
        .gte("effective_to", row.service_date)
        .lte("tier_min", paxCount)
        .or(`tier_max.is.null,tier_max.gte.${paxCount}`);
      if (prices && prices.length > 0) {
        row.unit_price = prices.reduce((s, p: any) => s + Number(p.unit_price), 0);
        row.total_price = row.quantity * row.unit_price;
      }
    }

    const { error } = await supabase.from("order_items").insert(rows);
    if (error) console.error("Template load error:", error);
    else fetchItems();
  }

  async function resolvePrice(serviceItemId: string, date: string) {
    // Same SUM-with-tier-filter logic as loadTemplate, see comment there.
    // Falls back to pax=1 when totalPax not yet loaded (catch-all rows still match).
    const pax = totalPax ?? 1;
    const { data: prices } = await supabase
      .from("service_item_prices").select("unit_price")
      .eq("service_item_id", serviceItemId)
      .eq("tour_type_id", booking.tour_type_id)
      .lte("effective_from", date).gte("effective_to", date)
      .lte("tier_min", pax)
      .or(`tier_max.is.null,tier_max.gte.${pax}`);
    if (!prices || prices.length === 0) return 0;
    return prices.reduce((s, p: any) => s + Number(p.unit_price), 0);
  }

  async function resolveServicePrice(s: ServiceItem, date: string): Promise<number> {
    // 1. Try tour-type specific pricing
    const priceFromTable = await resolvePrice(s.id, date);
    if (priceFromTable > 0) return priceFromTable;
    // 2. Fallback to service item's default_price
    return s.default_price || 0;
  }

  function openAdd() {
    setSelectedService(null);
    setServiceSearch("");
    setEditEndDate("");
    setEditing({
      service_date: booking.start_date,
      // quantity left undefined so input appears empty; handleSelectService fills it
      unit_price: 0,
      total_price: 0,
      is_template_item: false,
    });
    setDialogOpen(true);
  }

  function openEdit(item: OrderItem) {
    setSelectedService(serviceItems.find(s => s.id === item.service_item_id) || null);
    setServiceSearch("");
    setEditEndDate("");
    setEditing({ ...item });
    setDialogOpen(true);
  }

  async function handleSelectService(s: ServiceItem) {
    setSelectedService(s);
    const defaultQty = s.unit_type === "pax" ? (totalPax ?? 1) : 1;
    const date = editing?.service_date || booking.start_date;
    const price = date ? await resolveServicePrice(s, date) : (s.default_price || 0);
    setEditing((p) => p ? {
      ...p,
      service_item_id: s.id,
      quantity: defaultQty,
      unit_price: price,
      total_price: defaultQty * price,
    } : p);
  }

  async function handleSave() {
    if (!editing?.service_item_id || !editing?.service_date) {
      toast.error("Service item and date are required"); return;
    }
    setSaving(true);
    const qty = editing.quantity || 1;
    const unitPrice = editing.unit_price || 0;
    const total = qty * unitPrice;
    const { id, service_items, ...payload } = editing as any;
    payload.total_price = total;

    let error;
    if (id) {
      // Edit existing — single row
      ({ error } = await supabase.from("order_items").update(payload).eq("id", id));
    } else if (editEndDate && editEndDate > editing.service_date!) {
      // Multi-day: one row per day, each row uses the form qty (e.g. 1/day or 2 pax/day)
      const rows = [];
      const cur = new Date(editing.service_date!);
      const end = new Date(editEndDate);
      while (cur < end) {
        const dateStr = cur.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
        rows.push({ ...payload, booking_id: booking.id, service_date: dateStr });
        cur.setDate(cur.getDate() + 1);
      }
      ({ error } = await supabase.from("order_items").insert(rows));
      if (!error) toast.success(`Added ${rows.length} rows`);
    } else {
      ({ error } = await supabase.from("order_items").insert({ ...payload, booking_id: booking.id }));
    }
    if (error) toast.error(error.message);
    else {
      // Auto-create revenue folio entry for new items with a price
      if (!id && total > 0) {
        // Fetch tx code inline to avoid race condition with state
        const { data: txData } = await supabase
          .from("transaction_codes").select("id").eq("type", "revenue").eq("active", true).order("code").limit(1);
        const txId = txData?.[0]?.id;
        if (txId) {
          const svcName = selectedService ? `${selectedService.code} - ${selectedService.name}` : "";
          const rows_count = (editEndDate && editEndDate > (editing?.service_date || ""))
            ? Math.round((new Date(editEndDate).getTime() - new Date(editing!.service_date!).getTime()) / 86400000)
            : 1;
          const folioTotal = total * rows_count;
          const { error: folioErr } = await supabase.from("folio_lines").insert({
            booking_id: booking.id,
            type: "revenue",
            amount: folioTotal,
            status: "posted",
            posted_at: new Date().toISOString(),
            transaction_code_id: txId,
            description: `${svcName}${editing?.notes ? ` (${editing.notes})` : ""}`,
          });
          if (folioErr) toast.error(`Folio error: ${folioErr.message}`);
        } else {
          toast.warning("No revenue transaction code found — item saved but folio not updated");
        }
      }
      setDialogOpen(false);
      fetchItems();
    }
    setSaving(false);
  }

  async function handleDelete(item: OrderItem) {
    if (!confirm("Delete this item?")) return;
    await supabase.from("order_items").delete().eq("id", item.id);
    fetchItems();
  }

  // Sync template + pax-type rows to current totalPax. Skips:
  //   - non-template rows (user manually added → respect their qty)
  //   - non-pax unit_type rows (day/round → not driven by guest count)
  //   - rows already at the right qty
  async function syncToPax() {
    if (totalPax == null) return;
    const targets = items.filter(
      (i) => i.is_template_item && i.service_items?.unit_type === "pax" && i.quantity !== totalPax,
    );
    if (targets.length === 0) {
      toast.info("All template pax rows already match current pax count");
      return;
    }
    setSyncing(true);
    const errors: string[] = [];
    for (const i of targets) {
      const newTotal = totalPax * Number(i.unit_price);
      const { error } = await supabase
        .from("order_items")
        .update({ quantity: totalPax, total_price: newTotal })
        .eq("id", i.id);
      if (error) errors.push(error.message);
    }
    setSyncing(false);
    if (errors.length > 0) {
      toast.error(`Sync failed: ${errors[0]}`);
    } else {
      toast.success(`Synced ${targets.length} item(s) to ${totalPax} pax`);
    }
    fetchItems();
  }

  const grandTotal = items.reduce((sum, i) => sum + Number(i.total_price), 0);

  // Detect template + pax-type rows whose qty doesn't match current pax — prompt user to sync.
  const paxMismatchCount = totalPax == null ? 0 : items.filter(
    (i) => i.is_template_item && i.service_items?.unit_type === "pax" && i.quantity !== totalPax,
  ).length;

  const dateGroups = items.reduce((acc, item) => {
    const d = item.service_date;
    if (!acc[d]) acc[d] = [];
    acc[d].push(item);
    return acc;
  }, {} as Record<string, OrderItem[]>);

  // Service item picker groups
  const filteredServices = serviceSearch
    ? serviceItems.filter(s =>
        `${s.code} ${s.name} ${s.category} ${s.subcategory}`.toLowerCase().includes(serviceSearch.toLowerCase())
      )
    : serviceItems;

  const serviceGroups = filteredServices.reduce((acc, s) => {
    const key = s.category || "Other";
    if (!acc[key]) acc[key] = [];
    acc[key].push(s);
    return acc;
  }, {} as Record<string, ServiceItem[]>);

  return (
    <div className="rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
      <div className="flex items-center justify-between border-b border-[#e5e7eb] px-5 py-3">
        <div className="flex items-center gap-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#111827]"><Package className="h-4 w-4 text-[#74a2b4]" />Items</h3>
          <span className="text-xs text-[#6b7280]">
            Total: <span className="font-semibold text-[#111827]">{grandTotal.toLocaleString()}</span>
          </span>
          {totalPax != null && (
            <span className="text-xs text-[#6b7280]">
              Pax: <span className="font-semibold text-[#111827]">{totalPax}</span>
            </span>
          )}
          {paxMismatchCount > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700"
              title={`${paxMismatchCount} template pax row(s) don't match current pax (${totalPax}). Click "Sync to pax" to fix.`}
            >
              <AlertTriangle className="h-3 w-3" />
              {paxMismatchCount} row{paxMismatchCount > 1 ? "s" : ""} ≠ {totalPax} pax
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {paxMismatchCount > 0 && (
            <button
              onClick={syncToPax}
              disabled={syncing}
              className="flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
              title="Recalculate qty for template + pax-type rows. Manually edited rows are not touched."
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing..." : "Sync to pax"}
            </button>
          )}
          <ItineraryFile booking={booking} />
          <button onClick={openAdd} className="flex items-center gap-1 rounded-md bg-[#74a2b4] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#628d9e]">
            <Plus className="h-3.5 w-3.5" /> Add Item
          </button>
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-6" />
              <TableHead className="w-[120px]">Date</TableHead>
              <TableHead className="w-[300px]">Service</TableHead>
              <TableHead className="w-[80px]">Qty</TableHead>
              <TableHead className="w-[90px] text-right">Unit Price</TableHead>
              <TableHead className="w-[80px] text-right">Total</TableHead>
              <TableHead>Notes</TableHead>
              <TableHead className="w-[80px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No items</TableCell></TableRow>
            ) : Object.entries(dateGroups).sort(([a], [b]) => a.localeCompare(b)).map(([date, dayItems]) => {
              const dayNum = booking.start_date
                ? Math.round((new Date(date).getTime() - new Date(booking.start_date).getTime()) / 86400000) + 1
                : null;
              return (
                <SortableContext key={date} items={dayItems.map((i) => i.id)} strategy={verticalListSortingStrategy}>
                  {dayItems.map((item, idx) => (
                    <SortableItemRow key={item.id} id={item.id} isFirst={idx === 0}
                      dayNum={dayNum} date={date} rowSpanCount={dayItems.length}>
                      <TableCell>
                        <span className="flex items-center gap-2">
                          <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.service_items?.color || "#6B7280" }} />
                          {item.service_items?.category && <span className="text-[10px] font-medium uppercase tracking-wide text-[#9ca3af]">{item.service_items.category} ·</span>}
                          <span className="text-sm">{item.service_items?.name}</span>
                          {item.is_template_item && <span className="rounded bg-[#f3f4f6] px-1.5 py-0.5 text-[10px] text-[#9ca3af]">TPL</span>}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm">{item.quantity} {item.service_items?.unit_type}</TableCell>
                      <TableCell className="text-right text-sm">{Number(item.unit_price).toLocaleString()}</TableCell>
                      <TableCell className="text-right text-sm font-medium">{Number(item.total_price).toLocaleString()}</TableCell>
                      <TableCell className="text-xs text-[#6b7280]">
                        {item.notes ? <NoteCell note={item.notes} /> : ""}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="sm" onClick={() => openEdit(item)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="sm" className="text-red-400 hover:text-red-600 hover:bg-red-50" onClick={() => handleDelete(item)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </SortableItemRow>
                  ))}
                </SortableContext>
              );
            })}
          </TableBody>
        </Table>
      </DndContext>

      {/* Add / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:!max-w-2xl">
          <DialogHeader>
            <DialogTitle>{(editing as any)?.id ? "Edit Item" : "Add Item"}</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="grid grid-cols-2 gap-4 py-1" style={{ maxHeight: "65vh", overflow: "hidden" }}>
              {/* Left: service picker */}
              <div className="flex flex-col gap-2 overflow-hidden">
                <Input
                  placeholder="Search service..."
                  value={serviceSearch}
                  onChange={(e) => setServiceSearch(e.target.value)}
                  className="h-8 text-sm"
                />
                <div className="overflow-y-auto rounded-md border text-sm" style={{ maxHeight: "calc(65vh - 80px)" }}>
                  {Object.entries(serviceGroups).map(([cat, services]) => (
                    <div key={cat}>
                      <div className="sticky top-0 bg-[#f9fafb] px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#9ca3af]">{cat}</div>
                      {services.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => handleSelectService(s)}
                          className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-[#f0f9ff] ${
                            selectedService?.id === s.id ? "bg-[#e0f2fe] font-medium" : ""
                          }`}
                        >
                          <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                          <span className="truncate">{s.name}</span>
                          <span className="ml-auto shrink-0 text-[10px] text-[#9ca3af]">{s.unit_type}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>

              {/* Right: form */}
              <div className="flex flex-col gap-3">
                {selectedService && (
                  <div className="flex items-center gap-2 rounded-lg bg-[#f0f9ff] px-3 py-2">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: selectedService.color }} />
                    <span className="text-sm font-medium">{selectedService.code} - {selectedService.name}</span>
                  </div>
                )}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">{!(editing as any)?.id && editEndDate ? "Start Date *" : "Date *"}</Label>
                    {!(editing as any)?.id && (
                      <button
                        type="button"
                        onClick={() => setEditEndDate(editEndDate ? "" : editing?.service_date || "")}
                        className="text-[10px] text-[#74a2b4] hover:underline"
                      >
                        {editEndDate ? "✕ Single day" : "+ Multi-day range"}
                      </button>
                    )}
                  </div>
                  <DatePicker
                    value={editing.service_date || ""}
                    onChange={async (d) => {
                      const price = editing.service_item_id ? await resolvePrice(editing.service_item_id, d) : editing.unit_price || 0;
                      setEditing((p) => p ? { ...p, service_date: d, unit_price: price, total_price: (p.quantity || 1) * price } : p);
                    }}
                  />
                </div>
                {!(editing as any)?.id && editEndDate !== "" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">End Date</Label>
                    <DatePicker
                      value={editEndDate}
                      onChange={(v) => setEditEndDate(v)}
                      defaultMonth={editing.service_date || ""}
                    />
                    {editEndDate && editing?.service_date && editEndDate > editing.service_date && (
                      <p className="text-[11px] text-[#74a2b4]">
                        {Math.round((new Date(editEndDate).getTime() - new Date(editing.service_date).getTime()) / 86400000)} rows will be created (one per day)
                      </p>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Qty {selectedService && `(${selectedService.unit_type})`}</Label>
                    <Input
                      type="number" step="1" min={1}
                      value={editing.quantity ?? ""}
                      placeholder="1"
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === "") {
                          setEditing((p) => p ? { ...p, quantity: undefined as any, total_price: 0 } : p);
                        } else {
                          const q = parseFloat(raw);
                          if (!isNaN(q)) setEditing((p) => p ? { ...p, quantity: q, total_price: q * (p.unit_price || 0) } : p);
                        }
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Unit Price</Label>
                    <Input
                      type="number" step="0.01" min={0}
                      value={editing.unit_price || ""}
                      placeholder="0"
                      onChange={(e) => {
                        const p = parseFloat(e.target.value) || 0;
                        setEditing((prev) => prev ? { ...prev, unit_price: p, total_price: (prev.quantity || 1) * p } : prev);
                      }}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Total</Label>
                  <Input type="number" value={editing.total_price ?? 0} disabled className="bg-[#f9fafb]" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Notes</Label>
                  <Textarea
                    rows={4}
                    value={editing.notes || ""}
                    onChange={(e) => setEditing((p) => p ? { ...p, notes: e.target.value } : p)}
                    placeholder="貼上任何格式的內容..."
                    className="font-mono text-xs resize-none"
                  />
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <button onClick={() => setDialogOpen(false)} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">Cancel</button>
            <button
              onClick={handleSave} disabled={saving || !editing?.service_item_id}
              className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e] disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
