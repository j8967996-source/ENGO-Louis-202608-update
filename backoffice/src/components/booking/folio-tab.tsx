"use client";

import { useEffect, useState, useCallback } from "react";
import { Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";

interface FolioLine {
  id: string;
  type: string;
  amount: number;
  status: string;
  reference_number: string | null;
  description: string | null;
  created_by: string | null;
  posted_by: string | null;
  posted_at: string | null;
  created_at: string;
  transaction_codes: { code: string; name: string; type: string } | null;
  sales_remittances: { remittance_number: string } | null;
}

interface TransactionCode {
  id: string;
  code: string;
  name: string;
  type: string;
}

interface Remittance {
  id: string;
  remittance_number: string;
}

type ModalType = "payment" | "revenue" | "refund" | "discount" | null;

export function FolioTab({ booking, onRefresh }: { booking: BookingData; onRefresh: () => void }) {
  const supabase = createClient();
  const [lines, setLines] = useState<FolioLine[]>([]);
  const [txCodes, setTxCodes] = useState<TransactionCode[]>([]);
  const [remittances, setRemittances] = useState<Remittance[]>([]);
  const [modalType, setModalType] = useState<ModalType>(null);
  const [saving, setSaving] = useState(false);
  const [activePax, setActivePax] = useState(0);
  const [suggestedHint, setSuggestedHint] = useState<string | null>(null);
  const [fetchDone, setFetchDone] = useState(false);
  const [autoLoaded, setAutoLoaded] = useState(false);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [modalKey, setModalKey] = useState(0);
  // 報價表 (緩存避免重複查): 第一次 mount 時撈一次, auto-insert 跟 openModal 都用這份
  const [priceTier, setPriceTier] = useState<{ unit_price: number } | null>(null);

  // Form state
  const [form, setForm] = useState({
    transaction_code_id: "",
    remittance_id: "",
    amount: "",
    reference_number: "",
    description: "",
    reason: "",
  });

  const fetchFolio = useCallback(async () => {
    const { data } = await supabase
      .from("folio_lines")
      .select("*, transaction_code_id, remittance_id, transaction_codes(code, name, type), sales_remittances(remittance_number)")
      .eq("booking_id", booking.id)
      .order("created_at", { ascending: false });
    setLines((data as unknown as FolioLine[]) || []);
    setFetchDone(true);
  }, [booking.id]);

  useEffect(() => {
    // 並行撈所有初始資料 (取代原本各跑各的 .then)
    (async () => {
      const [folioP, txP, remP, guestP, priceP] = await Promise.all([
        // folio: fetchFolio 自己會 setLines + setFetchDone
        fetchFolio(),
        supabase.from("transaction_codes").select("id, code, name, type").eq("active", true).order("code"),
        supabase.from("sales_remittances").select("id, remittance_number").eq("status", "open").order("remittance_number"),
        supabase.from("guests").select("id").eq("booking_id", booking.id).eq("is_cancelled", false),
        // 預先撈報價, 避免後面 auto-insert + openModal 各自重撈
        booking.tour_type_id && booking.start_date
          ? supabase
              .from("service_item_prices")
              .select("unit_price, tier_min, tier_max")
              .eq("tour_type_id", booking.tour_type_id)
              .lte("effective_from", booking.start_date)
              .gte("effective_to", booking.start_date)
              .order("tier_min", { ascending: false })
          : Promise.resolve({ data: [] }),
      ]);
      setTxCodes(txP.data || []);
      setRemittances(remP.data || []);
      const pax = guestP.data?.length || 0;
      setActivePax(pax);
      // 從拉到的價格挑符合人數的那一筆
      const matchingPrice = (priceP.data || []).find((p: any) =>
        (p.tier_min ?? 0) <= pax && (p.tier_max == null || p.tier_max >= pax)
      ) || (priceP.data || [])[0];
      if (matchingPrice) setPriceTier(matchingPrice);
    })();

    // Realtime: auto-refresh when folio_lines change (e.g. from ItemsSection)
    const channel = supabase
      .channel(`folio_lines:${booking.id}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "folio_lines",
        filter: `booking_id=eq.${booking.id}`,
      }, () => fetchFolio())
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchFolio, booking.id]);

  // Auto-insert revenue if folio is empty and pricing exists (用緩存的 priceTier, 不再重撈)
  useEffect(() => {
    if (!fetchDone || autoLoaded || activePax === 0 || !priceTier || txCodes.length === 0) return;
    const hasRevenue = lines.some((l) => l.type === "revenue");
    if (hasRevenue) { setAutoLoaded(true); return; }

    setAutoLoaded(true);
    (async () => {
      const unitPrice = priceTier.unit_price;
      const total = unitPrice * activePax;
      const revCode = txCodes.find((c) => c.type === "revenue");
      if (!revCode) return;

      await supabase.from("folio_lines").insert({
        booking_id: booking.id,
        type: "revenue",
        amount: total,
        status: "posted",
        posted_at: new Date().toISOString(),
        transaction_code_id: revCode.id,
        description: `Group Fee ${unitPrice.toLocaleString()} × ${activePax} pax`,
      });
      fetchFolio();
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchDone, activePax, txCodes.length, priceTier]);

  function resetForm() {
    setForm({ transaction_code_id: "", remittance_id: "", amount: "", reference_number: "", description: "", reason: "" });
    setSuggestedHint(null);
  }

  async function openModal(type: ModalType) {
    resetForm();
    setEditingLineId(null);
    setModalKey((k) => k + 1);
    setModalType(type);

    if (type === "revenue" && priceTier && activePax > 0) {
      const unitPrice = priceTier.unit_price;
      const total = unitPrice * activePax;
      setForm((p) => ({ ...p, amount: String(total) }));
      setSuggestedHint(
        `TWD ${unitPrice.toLocaleString()} /pax × ${activePax} pax = TWD ${total.toLocaleString()}`
      );
    }
  }

  async function handlePost() {
    if (!form.amount || parseFloat(form.amount) === 0) {
      toast.error("Amount is required"); return;
    }
    if (!form.transaction_code_id) {
      toast.error("Please select a transaction code"); return;
    }
    setSaving(true);

    const amount = parseFloat(form.amount);
    let description = form.description;
    if (modalType === "refund" && form.reason) {
      description = `[REFUND Reason: ${form.reason}]${form.description ? ` ${form.description}` : ""}`;
    }
    if (modalType === "revenue" && form.reason) {
      description = `[REVENUE: ${form.reason}]${form.description ? ` ${form.description}` : ""}`;
    }

    const payload = {
      type: modalType === "refund" ? "refund" : modalType === "discount" ? "revenue" : modalType!,
      amount: (modalType === "refund" || modalType === "discount") ? -Math.abs(amount) : amount,
      status: "posted",
      posted_at: new Date().toISOString(),
      transaction_code_id: form.transaction_code_id,
      remittance_id: form.remittance_id || null,
      reference_number: form.reference_number || null,
      description: description || null,
    };

    let error;
    if (editingLineId) {
      ({ error } = await supabase.from("folio_lines").update(payload).eq("id", editingLineId));
    } else {
      ({ error } = await supabase.from("folio_lines").insert({ ...payload, booking_id: booking.id }));
    }
    if (error) toast.error(error.message);
    else {
      toast.success(editingLineId ? "Updated" : "Saved");
      setModalType(null);
      setEditingLineId(null);
      fetchFolio();
    }
    setSaving(false);
  }

  async function handleConfirmPost(line: FolioLine) {
    const { error } = await supabase
      .from("folio_lines")
      .update({ status: "posted", posted_at: new Date().toISOString() })
      .eq("id", line.id);
    if (error) toast.error(error.message);
    else { toast.success("Posted"); fetchFolio(); }
  }

  async function handleVoid(line: FolioLine) {
    if (!confirm("Void this entry?")) return;
    const { error } = await supabase
      .from("folio_lines")
      .update({ status: "void" })
      .eq("id", line.id);
    if (error) toast.error(error.message);
    else { toast.success("Voided"); fetchFolio(); }
  }

  async function handleDelete(line: FolioLine) {
    if (!confirm("Permanently delete this entry?")) return;
    const { error } = await supabase.from("folio_lines").delete().eq("id", line.id);
    if (error) toast.error(error.message);
    else { toast.success("Deleted"); fetchFolio(); }
  }

  function openEdit(line: FolioLine) {
    setEditingLineId(line.id);
    setModalKey((k) => k + 1);
    setForm({
      transaction_code_id: (line as any).transaction_code_id ?? "",
      remittance_id: (line as any).remittance_id ?? "",
      amount: String(Math.abs(Number(line.amount))),
      reference_number: line.reference_number || "",
      description: line.description || "",
      reason: "",
    });
    setSuggestedHint(null);
    setModalType(line.type === "refund" ? "refund" : line.type as ModalType);
  }

  async function handleSyncItems() {
    const { data: orderItems } = await supabase
      .from("order_items")
      .select("total_price, unit_price, quantity, service_date, service_items(code, name, unit_type)")
      .eq("booking_id", booking.id)
      .gt("total_price", 0)
      .order("service_date");

    if (!orderItems || orderItems.length === 0) {
      toast.info("No priced items to sync"); return;
    }

    const txId = txCodes.find((c) => c.type === "revenue")?.id;
    if (!txId) { toast.error("No revenue transaction code found"); return; }

    const itemsTotal = orderItems.reduce((sum: number, i: any) => sum + Number(i.total_price), 0);
    const desc = (orderItems as any[]).map((item: any) => {
      const svc = item.service_items;
      return svc
        ? `${svc.code} ${Number(item.unit_price).toLocaleString()}×${item.quantity}`
        : `${item.service_date}`;
    }).join(" | ");

    const { error } = await supabase.from("folio_lines").insert({
      booking_id: booking.id,
      type: "revenue",
      amount: itemsTotal,
      status: "posted",
      posted_at: new Date().toISOString(),
      transaction_code_id: txId,
      description: desc,
    });
    if (error) toast.error(error.message);
    else { toast.success(`Synced TWD ${itemsTotal.toLocaleString()}`); fetchFolio(); }
  }

  // Separate revenue vs payment lines
  const revenueLines = lines.filter((l) => l.type === "revenue");
  const paymentLines = lines.filter((l) => l.type === "payment" || l.type === "refund");

  const totalRevenue = revenueLines
    .filter((l) => l.status === "posted")
    .reduce((sum, l) => sum + Number(l.amount), 0);
  const totalPayment = paymentLines
    .filter((l) => l.status === "posted")
    .reduce((sum, l) => sum + Number(l.amount), 0);
  const balance = totalRevenue - totalPayment;

  const paymentCodes = txCodes.filter((c) => c.type === "payment");
  const revenueCodes = txCodes.filter((c) => c.type === "revenue");

  function renderLine(line: FolioLine) {
    return (
      <div
        key={line.id}
        className={`flex items-start justify-between rounded-lg border p-3 ${
          line.status === "void"
            ? "border-red-200 bg-red-50/50 opacity-60"
            : line.status === "pending"
              ? "border-amber-200 bg-amber-50/50"
              : "border-[#e5e7eb] bg-white"
        }`}
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">
              {line.transaction_codes?.code || "N/A"}
            </span>
            <Badge
              variant={line.status === "posted" ? "default" : line.status === "pending" ? "outline" : "destructive"}
              className="text-[10px]"
            >
              {line.status}
            </Badge>
            {line.type === "refund" && (
              <Badge variant="destructive" className="text-[10px]">Refund</Badge>
            )}
            {line.type === "revenue" && Number(line.amount) < 0 && (
              <Badge className="text-[10px] bg-orange-100 text-orange-700 border-orange-200">Discount</Badge>
            )}
          </div>
          <div className="text-xs text-[#6b7280]">
            {line.transaction_codes?.name}
            {line.reference_number && <span className="ml-2">Ref: {line.reference_number}</span>}
          </div>
          {line.description && <div className="text-xs text-[#9ca3af]">{line.description}</div>}
          <div className="text-[10px] text-[#9ca3af]">
            {formatDateTime(line.created_at)}
            {line.sales_remittances && <span className="ml-2">SR: {line.sales_remittances.remittance_number}</span>}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-1.5">
            <span className={`text-sm font-semibold ${Number(line.amount) < 0 ? "text-red-600" : "text-[#111827]"}`}>
              {Number(line.amount) < 0 ? "-" : ""}{Math.abs(Number(line.amount)).toLocaleString()}
            </span>
            {line.status !== "void" && (
              <button onClick={() => openEdit(line)} className="rounded p-0.5 text-[#9ca3af] hover:text-[#374151] hover:bg-[#f3f4f6]">
                <Pencil className="h-3 w-3" />
              </button>
            )}
          </div>
          {line.status === "pending" && (
            <div className="flex gap-1">
              <button onClick={() => handleConfirmPost(line)} className="rounded bg-green-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-green-700">
                Post
              </button>
              <button onClick={() => handleVoid(line)} className="rounded bg-red-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-red-600">
                Void
              </button>
            </div>
          )}
          {line.status === "posted" && (
            <button onClick={() => handleVoid(line)} className="rounded px-2 py-0.5 text-[10px] font-medium text-[#9ca3af] hover:text-red-600 hover:bg-red-50">
              Void
            </button>
          )}
          {line.status === "void" && (
            <button onClick={() => handleDelete(line)} className="rounded px-2 py-0.5 text-[10px] font-medium text-red-400 hover:text-red-700 hover:bg-red-50">
              Delete
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary bar */}
      <div className="flex items-center gap-6 rounded-xl border border-[#e5e7eb] bg-white px-5 py-3 shadow-sm shadow-black/[0.03]">
        <div>
          <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Revenue (Posted)</div>
          <div className="text-lg font-semibold text-[#111827]">{totalRevenue.toLocaleString()}</div>
        </div>
        <div className="text-xl text-[#e5e7eb]">-</div>
        <div>
          <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Payments (Posted)</div>
          <div className="text-lg font-semibold text-[#111827]">{totalPayment.toLocaleString()}</div>
        </div>
        <div className="text-xl text-[#e5e7eb]">=</div>
        <div>
          <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Balance</div>
          <div className={`text-lg font-semibold ${balance > 0 ? "text-amber-600" : balance < 0 ? "text-red-600" : "text-green-600"}`}>
            {balance.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Two columns */}
      <div className="grid gap-5 md:grid-cols-2">
        {/* Left: Revenue */}
        <div className="rounded-xl border border-[#e5e7eb] bg-[#fafafa] shadow-sm shadow-black/[0.03]">
          <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
            <h3 className="text-sm font-semibold text-[#111827]">Revenue</h3>
            <div className="flex gap-2">
              <button onClick={handleSyncItems} className="rounded-md border border-[#d1d5db] px-3 py-1 text-xs font-medium text-[#6b7280] hover:bg-[#f3f4f6]">
                ↑ Sync Items
              </button>
              <button onClick={() => openModal("revenue")} className="rounded-md bg-[#74a2b4] px-3 py-1 text-xs font-medium text-white hover:bg-[#628d9e]">
                + Revenue
              </button>
              <button onClick={() => openModal("discount")} className="rounded-md border border-orange-300 px-3 py-1 text-xs font-medium text-orange-600 hover:bg-orange-50">
                − Discount
              </button>
            </div>
          </div>
          <div className="space-y-2 p-4">
            {revenueLines.length === 0 ? (
              <p className="text-center text-xs text-[#9ca3af]">No revenue entries</p>
            ) : revenueLines.map(renderLine)}
          </div>
        </div>

        {/* Right: Payment */}
        <div className="rounded-xl border border-[#e5e7eb] bg-[#fafafa] shadow-sm shadow-black/[0.03]">
          <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
            <h3 className="text-sm font-semibold text-[#111827]">Payments</h3>
            <div className="flex gap-2">
              <button onClick={() => openModal("payment")} className="rounded-md bg-[#74a2b4] px-3 py-1 text-xs font-medium text-white hover:bg-[#628d9e]">
                + Payment
              </button>
              <button onClick={() => openModal("refund")} className="rounded-md border border-red-300 px-3 py-1 text-xs font-medium text-red-600 hover:bg-red-50">
                + Refund
              </button>
            </div>
          </div>
          <div className="space-y-2 p-4">
            {paymentLines.length === 0 ? (
              <p className="text-center text-xs text-[#9ca3af]">No payment entries</p>
            ) : paymentLines.map(renderLine)}
          </div>
        </div>
      </div>

      {/* Add Modal */}
      <Dialog open={!!modalType} onOpenChange={(open) => { if (!open) { setModalType(null); setEditingLineId(null); resetForm(); } }}>
        <DialogContent key={modalKey} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingLineId
              ? `Edit ${modalType === "payment" ? "Payment" : modalType === "revenue" ? "Revenue" : modalType === "discount" ? "Discount" : "Refund"}`
              : modalType === "payment" ? "Add Payment" : modalType === "revenue" ? "Add Revenue" : modalType === "discount" ? "Add Discount" : "Add Refund"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>Sales Remittance</Label>
              <Select value={form.remittance_id || undefined} onValueChange={(v) => setForm((p) => ({ ...p, remittance_id: v ?? "" }))}>
                <SelectTrigger><SelectValue placeholder="Select open remittance..." /></SelectTrigger>
                <SelectContent>
                  {remittances.map((r) => (
                    <SelectItem key={r.id} value={r.id}>{r.remittance_number}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{modalType === "payment" ? "Payment Method *" : "Revenue Code *"}</Label>
              <Select value={form.transaction_code_id || undefined} onValueChange={(v) => setForm((p) => ({ ...p, transaction_code_id: v ?? "" }))}>
                <SelectTrigger>
                  <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                    {form.transaction_code_id
                      ? (() => { const c = txCodes.find((x) => x.id === form.transaction_code_id); return c ? `${c.code} - ${c.name}` : null; })()
                      : <span className="text-muted-foreground">Select...</span>}
                  </span>
                </SelectTrigger>
                <SelectContent>
                  {(modalType === "payment" ? paymentCodes : revenueCodes).map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.code} - {c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Amount *</Label>
              <Input type="number" step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))} placeholder="0.00" />
              {modalType === "revenue" && suggestedHint && (
                <div className="flex items-center gap-2 rounded-md bg-blue-50 border border-blue-100 px-3 py-1.5 text-xs text-blue-700">
                  <span>💡 Suggested: {suggestedHint}</span>
                  <button
                    type="button"
                    className="ml-auto shrink-0 rounded bg-blue-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-blue-700"
                    onClick={() => {
                      const total = suggestedHint.match(/TWD ([\d,]+)$/)?.[1]?.replace(/,/g, "");
                      if (total) setForm((p) => ({ ...p, amount: total }));
                    }}
                  >
                    Apply
                  </button>
                </div>
              )}
            </div>
            {modalType === "refund" && (
              <div className="space-y-1.5">
                <Label>Reason for Refund *</Label>
                <Input value={form.reason} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} placeholder="e.g. Weather cancellation" />
              </div>
            )}
            {(modalType === "revenue" || modalType === "discount") && (
              <div className="space-y-1.5">
                <Label>{modalType === "discount" ? "Discount Reason *" : "Reason"}</Label>
                <Input value={form.reason} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} placeholder={modalType === "discount" ? "e.g. Early bird, Group promo" : "Optional reconciliation note"} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Reference No.</Label>
              <Input value={form.reference_number} onChange={(e) => setForm((p) => ({ ...p, reference_number: e.target.value }))} placeholder="Check #, auth code, etc." />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <button onClick={() => setModalType(null)} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">Cancel</button>
            <button onClick={handlePost} disabled={saving}
              className={`rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${
                modalType === "refund" ? "bg-red-500 hover:bg-red-600" : "bg-[#74a2b4] hover:bg-[#628d9e]"
              }`}>
              {saving ? "Saving..." : editingLineId ? "Save" : modalType === "refund" ? "Add Refund" : "Add"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
