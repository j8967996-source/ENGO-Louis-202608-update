"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { Trash2, X, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { erpFetch } from "@/lib/erp-fetch";
import { ATTACHMENT_MAX_TOTAL_BYTES } from "@/lib/constants";
import { useErpProgress } from "@/components/erp-progress-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";

interface Vendor {
  id: string;
  vendor: string;
  vendor_name: string;
  request_category: string;
  payment_or_liquidation: string;
  description: string | null;
}
interface CostType {
  id: string;
  cost_type: string;
  debit_account: string;
  debit_sub_account: string;
}
interface BookingOpt {
  id: string;
  booking_number: string;
  start_date: string;
  end_date: string;
  representative_name: string | null;
  representative_contact: string | null;
}

type LineDraft = { id?: string; cost_type_id: string; amount: string; transaction_desc: string };

function renderDescription(template: string | null | undefined, date: string): string {
  if (!template) return "";
  const d = date ? new Date(date) : new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return template.replace(/YYYY\/MM/g, `${yyyy}/${mm}`);
}

async function generateBillNo(supabase: ReturnType<typeof createClient>, date: string) {
  const d = new Date(date);
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const prefix = `BL-${yy}${mm}${dd}-`;
  const { data } = await supabase
    .from("bills")
    .select("bill_no")
    .like("bill_no", `${prefix}%`)
    .order("bill_no", { ascending: false })
    .limit(1);
  let nextNum = 1;
  if (data && data.length > 0) {
    const lastNum = parseInt(data[0].bill_no.split("-").pop() || "0", 10);
    nextNum = lastNum + 1;
  }
  return `${prefix}${String(nextNum).padStart(3, "0")}`;
}

export default function BillDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const isNew = id === "new";
  const supabase = createClient();
  const erpProgress = useErpProgress();

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [costTypes, setCostTypes] = useState<CostType[]>([]);
  const [bookings, setBookings] = useState<BookingOpt[]>([]);
  const [bookingSearch, setBookingSearch] = useState("");

  const [billNo, setBillNo] = useState<string>("");
  const [status, setStatus] = useState<"draft" | "completed">("draft");
  const [acuRefNbr, setAcuRefNbr] = useState<string | null>(null);

  const [type, setType] = useState<"Bill" | "Reimbursement">("Bill");
  const [vendorId, setVendorId] = useState<string>("");
  const [date, setDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState<string>("");
  const [allocBookingIds, setAllocBookingIds] = useState<string[]>([]);
  const [allocationRule, setAllocationRule] = useState<"booking" | "pax">("booking");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);

  const [lines, setLines] = useState<LineDraft[]>([{ cost_type_id: "", amount: "", transaction_desc: "" }]);

  const totalAmount = Math.round(lines.reduce((s, l) => s + (parseFloat(l.amount) || 0), 0) * 100) / 100;

  const isCompleted = status === "completed";
  const allocOnlyEditable = isCompleted;

  const fetchAll = useCallback(async () => {
    const [v, c, b] = await Promise.all([
      supabase.from("vendors").select("id, vendor, vendor_name, request_category, payment_or_liquidation, description").eq("active", true).order("vendor"),
      supabase.from("cost_types").select("id, cost_type, debit_account, debit_sub_account").eq("active", true).order("cost_type"),
      supabase.from("bookings").select("id, booking_number, start_date, end_date, representative_name, representative_contact").order("start_date", { ascending: false }),
    ]);
    setVendors(v.data || []);
    setCostTypes(c.data || []);
    setBookings(b.data || []);
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Force reload when restored from bfcache
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  useEffect(() => {
    setAttachments([]);
    if (isNew) {
      setLoading(false);
      const qs = new URLSearchParams(window.location.search);
      const ids = qs.get("bookings");
      if (ids) setAllocBookingIds(ids.split(",").filter(Boolean));
      const t = qs.get("type");
      if (t === "Bill" || t === "Reimbursement") setType(t);
      return;
    }
    (async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from("bills")
        .select("*, bill_allocations(booking_id), bill_lines(id, cost_type_id, amount, transaction_desc)")
        .eq("id", id)
        .single();
      if (error || !data) {
        toast.error("Bill not found");
        setLoading(false);
        return;
      }
      setBillNo(data.bill_no);
      setStatus(data.status);
      setAcuRefNbr(data.acu_ref_nbr);
      setType(data.type);
      setVendorId(data.vendor_id || "");
      setDate(data.date);
      setDescription(data.description || "");
      setAllocBookingIds((data.bill_allocations || []).map((a: any) => a.booking_id));
      setAllocationRule((data.allocation_rule as "booking" | "pax") || "booking");
      const lns = (data.bill_lines || []).map((l: any) => ({
        id: l.id,
        cost_type_id: l.cost_type_id || "",
        amount: String(l.amount ?? ""),
        transaction_desc: l.transaction_desc || "",
      }));
      // Fallback: legacy bills with cost_type_id on bill row but no bill_lines
      if (lns.length === 0 && data.cost_type_id) {
        lns.push({ cost_type_id: data.cost_type_id, amount: String(data.amount ?? ""), transaction_desc: data.transaction_desc || "" });
      }
      setLines(lns.length > 0 ? lns : [{ cost_type_id: "", amount: "", transaction_desc: "" }]);
      setLoading(false);
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isNew]);

  // Auto-fill description when vendor or date changes
  useEffect(() => {
    if (!vendorId || isCompleted) return;
    const v = vendors.find((x) => x.id === vendorId);
    if (!v) return;
    setDescription((curr) => {
      const prevTemplate = vendors.map((x) => renderDescription(x.description, date)).find((t) => t === curr);
      if (!curr || prevTemplate) {
        return renderDescription(v.description, date);
      }
      return curr;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId, date, vendors.length]);

  function toggleBooking(bid: string) {
    setAllocBookingIds((prev) => prev.includes(bid) ? prev.filter((x) => x !== bid) : [...prev, bid]);
  }

  function addLine() {
    setLines((prev) => [...prev, { cost_type_id: "", amount: "", transaction_desc: "" }]);
  }

  function updateLine(idx: number, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l, i) => i === idx ? { ...l, ...patch } : l));
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.length === 1 ? prev : prev.filter((_, i) => i !== idx));
  }

  function validateBeforeSave(): string | null {
    if (!vendorId) return "Vendor is required";
    if (!date) return "Date is required";
    if (lines.length === 0) return "At least one line is required";
    for (const [i, l] of lines.entries()) {
      if (!l.cost_type_id) return `Line ${i + 1}: Cost Type is required`;
      if (!l.amount || parseFloat(l.amount) <= 0) return `Line ${i + 1}: Amount must be > 0`;
    }
    return null;
  }

  async function handleSave(opts?: { skipNavigate?: boolean }): Promise<string | null> {
    const err = validateBeforeSave();
    if (err) { toast.error(err); return null; }
    setSaving(true);
    try {
      let savedId = id;
      if (isNew) {
        const billNoNew = await generateBillNo(supabase, date);
        const { data, error } = await supabase
          .from("bills")
          .insert({
            bill_no: billNoNew,
            type,
            vendor_id: vendorId,
            date,
            amount: totalAmount,
            description: description || null,
            allocation_rule: allocationRule,
            status: "draft",
          })
          .select("id, bill_no")
          .single();
        if (error || !data) { toast.error(error?.message || "Save failed"); return null; }
        savedId = data.id;
        setBillNo(data.bill_no);
      } else {
        const updates: Record<string, unknown> = {};
        if (!isCompleted) {
          updates.type = type;
          updates.vendor_id = vendorId;
          updates.date = date;
          updates.amount = totalAmount;
          updates.description = description || null;
        }
        // allocation_rule can be changed even when completed (no ERP impact)
        updates.allocation_rule = allocationRule;
        updates.updated_at = new Date().toISOString();
        const { error } = await supabase.from("bills").update(updates).eq("id", id);
        if (error) { toast.error(error.message); return null; }
      }

      // Replace lines (only if not completed)
      if (!isCompleted) {
        await supabase.from("bill_lines").delete().eq("bill_id", savedId);
        const rows = lines.map((l) => ({
          bill_id: savedId,
          cost_type_id: l.cost_type_id,
          amount: parseFloat(l.amount),
          transaction_desc: l.transaction_desc || null,
        }));
        const { error: lerr } = await supabase.from("bill_lines").insert(rows);
        if (lerr) { toast.warning(`Saved but lines failed: ${lerr.message}`); }
      }

      // Diff-based allocations update
      const { data: existing } = await supabase
        .from("bill_allocations")
        .select("booking_id")
        .eq("bill_id", savedId);
      const existingIds = new Set((existing || []).map((r: any) => r.booking_id));
      const desiredIds = new Set(allocBookingIds);

      const toDelete = [...existingIds].filter((bid) => !desiredIds.has(bid));
      if (toDelete.length > 0) {
        const { error: derr } = await supabase
          .from("bill_allocations")
          .delete()
          .eq("bill_id", savedId)
          .in("booking_id", toDelete);
        if (derr) toast.warning(`Allocation delete failed: ${derr.message}`);
      }

      const toInsert = [...desiredIds].filter((bid) => !existingIds.has(bid));
      if (toInsert.length > 0) {
        const rows = toInsert.map((bid) => ({ bill_id: savedId, booking_id: bid }));
        const { error: aerr } = await supabase.from("bill_allocations").insert(rows);
        if (aerr) toast.warning(`Allocation insert failed: ${aerr.message}`);
      }

      toast.success(isNew ? "Bill created" : `Saved (${desiredIds.size} allocation${desiredIds.size === 1 ? "" : "s"})`);
      if (isNew && !opts?.skipNavigate) router.replace(`/bills/${savedId}`);
      return savedId;
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirm() {
    if (allocBookingIds.length === 0) { toast.error("Please select at least one booking for allocation"); return; }
    if (!vendorId) { toast.error("Vendor required"); return; }
    if (lines.length === 0) { toast.error("At least one line required"); return; }
    // 附件太大就先擋在這裡. 讓它送出去的話 Bill 會先進 ERP, 然後附件那步被平台擋掉,
    // 變成「單建好了但附件沒上去」的半套狀態, 收拾起來比較麻煩.
    if (attachmentsTooLarge) { toast.error(tooLargeMessage); return; }
    setConfirming(true);
    setConfirmOpen(false);

    const hasAttachments = attachments.length > 0;
    const steps = [
      "Saving bill",
      "Pushing AP to Acumatica ERP",
      "Marking bill as completed",
      ...(hasAttachments ? [`Uploading ${attachments.length} attachment(s)`] : []),
    ];
    erpProgress.start(steps);

    try {
      const wasNew = isNew;
      // Step 0: save (insert + lines + allocations)
      const savedId = wasNew ? await handleSave({ skipNavigate: true }) : id;
      if (!savedId) {
        erpProgress.fail("Save failed");
        return;
      }

      const v = vendors.find((x) => x.id === vendorId);
      if (!v) {
        erpProgress.fail("Vendor missing");
        return;
      }
      erpProgress.next();

      const billDesc = description || renderDescription(v.description, date);
      const erpLines = lines.map((l) => {
        const ct = costTypes.find((x) => x.id === l.cost_type_id);
        const amt = parseFloat(l.amount);
        return {
          account: ct?.debit_account || "",
          sub_account: ct?.debit_sub_account || "",
          quantity: 1,
          unit_cost: amt,
          amount: amt,
          transaction_desc: l.transaction_desc || billDesc,
        };
      });

      // Step 1: ERP push
      const erpRes = await erpFetch("/api/erp/ap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendor: v.vendor,
          vendor_ref: type === "Reimbursement" ? "Reimbursement" : "Bill",
          date,
          description: billDesc,
          financial_branch: "ENGO",
          cash_account: "ENL-PHP-E",
          currency: "PHP",
          request_category: v.request_category,
          payment_or_liquidation: v.payment_or_liquidation,
          lines: erpLines,
        }),
      });
      const erpData = await erpRes.json();
      if (!erpData.success) {
        erpProgress.fail(`ERP push failed: ${erpData.error}`);
        return;
      }
      const refNbr = erpData.refNbr || null;
      const guid = erpData.guid || null;
      erpProgress.next();

      // Step 2: mark completed
      await supabase
        .from("bills")
        .update({ status: "completed", acu_ref_nbr: refNbr })
        .eq("id", savedId);
      setStatus("completed");
      setAcuRefNbr(refNbr);
      erpProgress.next();

      // Step 3 (optional): upload attachments
      if (hasAttachments && (refNbr || guid)) {
        try {
          const fd = new FormData();
          if (refNbr) fd.append("refNbr", refNbr);
          if (guid) fd.append("guid", guid);
          attachments.forEach((f) => fd.append("files", f));
          const fres = await erpFetch("/api/erp/ap/files", { method: "POST", body: fd });
          const fdata = await fres.json();
          if (!fdata.success) {
            const results = (fdata.results || []) as { filename: string; success: boolean; error?: string }[];
            keepFailedAttachments(results);
            const fails = results.filter((r) => !r.success).map((r) => r.filename).join(", ");
            // Bill 已經進 ERP 而且 DB 也寫了 completed — 這不是失敗.
            // 用 warn 不用 fail, 免得使用者以為整筆要重做 (重做會產生第二張 Bill).
            erpProgress.warn(
              `Bill confirmed${refNbr ? ` (${refNbr})` : ""}, but these attachments failed: ${fails || fdata.error}. ` +
              `They are still in the list — use "Upload to ERP" to retry just those.`
            );
            if (wasNew && savedId !== id) router.replace(`/bills/${savedId}`);
            return;
          }
          setAttachments([]);
        } catch (e: any) {
          // 這裡不知道有哪些已經傳上去了 (可能是網路斷在中間), 所以檔案全部留著,
          // 但要提醒使用者先去 Acumatica 看過再重試, 否則可能重複.
          erpProgress.warn(
            `Bill confirmed${refNbr ? ` (${refNbr})` : ""}, but attachment upload failed: ${e?.message || e}. ` +
            `Check the bill in Acumatica before retrying — some files may already be there.`
          );
          if (wasNew && savedId !== id) router.replace(`/bills/${savedId}`);
          return;
        }
      }

      erpProgress.success(`Bill confirmed${refNbr ? ` (${refNbr})` : ""}`);
      if (wasNew && savedId !== id) router.replace(`/bills/${savedId}`);
    } catch (e: unknown) {
      // 原本只有 finally 沒有 catch: 例外會往外拋, dialog 停在 running 一直轉而且關不掉.
      // 這裡不需要回滾 — bills 是 ERP 成功之後才寫 status: "completed", 順序本來就是對的.
      const msg = e instanceof Error ? e.message : String(e);
      erpProgress.fail(`ERP push failed: ${msg}`);
    } finally {
      setConfirming(false);
    }
  }

  async function handleDelete() {
    const { error } = await supabase.from("bills").delete().eq("id", id);
    if (error) { toast.error(error.message); return; }
    toast.success("Bill deleted");
    router.replace("/bills");
  }

  async function uploadAttachmentsToErp() {
    if (!acuRefNbr) { toast.error("Bill has no ERP reference; cannot upload attachments"); return; }
    if (attachments.length === 0) { toast.error("No files to upload"); return; }
    // 超過平台上限就先擋掉 — 送出去只會被 Vercel 擋在 route 之前, 回來的不是 JSON
    if (attachmentsTooLarge) { toast.error(tooLargeMessage); return; }
    setUploadingFiles(true);
    erpProgress.start([`Uploading ${attachments.length} attachment(s) to Acumatica`]);
    try {
      const sentCount = attachments.length;
      const fd = new FormData();
      fd.append("refNbr", acuRefNbr);
      attachments.forEach((f) => fd.append("files", f));
      const res = await erpFetch("/api/erp/ap/files", { method: "POST", body: fd });
      const data = await res.json();
      if (!data.success) {
        const results = (data.results || []) as { filename: string; success: boolean; error?: string }[];
        const okCount = results.filter((r) => r.success).length;
        keepFailedAttachments(results);
        const fails = results.filter((r) => !r.success).map((r) => `${r.filename}: ${r.error}`).join(" | ");
        // 部分成功用 warn: 東西確實有進 ERP, 而且清單裡現在只剩失敗的, 重試不會重複
        if (okCount > 0) {
          erpProgress.warn(`${okCount} uploaded, ${sentCount - okCount} failed: ${fails || data.error}`);
        } else {
          erpProgress.fail(`Upload failed: ${fails || data.error}`);
        }
      } else {
        setAttachments([]);
        erpProgress.success(`${sentCount} attachment(s) uploaded`);
      }
    } catch (e: any) {
      erpProgress.fail(`Upload error: ${e?.message || e}`);
    } finally {
      setUploadingFiles(false);
    }
  }

  function removeAttachment(idx: number) {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  }

  // ---- 附件相關的共用邏輯 ----

  function mb(bytes: number) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  // 附件是一次打包送出的, 所以看的是這一批的加總大小, 不是單檔
  const attachmentsTotalBytes = attachments.reduce((s, f) => s + f.size, 0);
  const attachmentsTooLarge = attachmentsTotalBytes > ATTACHMENT_MAX_TOTAL_BYTES;
  const tooLargeMessage =
    `Attachments total ${mb(attachmentsTotalBytes)}, over the ${mb(ATTACHMENT_MAX_TOTAL_BYTES)} limit. ` +
    `Remove or compress some files first.`;

  // 上傳結果進來後, 只保留「沒有成功」的檔案.
  //
  // route 是照 files 的順序逐一上傳、依序 push 結果, 所以 index 對得起來.
  // 成功的一定要移除: 不移除的話使用者按重試會把已經上傳好的再送一次,
  // Acumatica 上就出現重複附件.
  // 沒有對應結果的 (ERP session 過期會提前 break) 視為沒試到, 保留.
  function keepFailedAttachments(results: { success: boolean }[]) {
    setAttachments((prev) => prev.filter((_, i) => !results[i]?.success));
  }

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading...</div>;

  const filteredBookings = bookings.filter((b) => {
    if (!bookingSearch) return true;
    const q = bookingSearch.toLowerCase();
    return [
      b.booking_number,
      b.representative_name,
    ].some((v) => v?.toLowerCase().includes(q));
  });

  const allocCount = allocBookingIds.length;
  const perAlloc = allocCount > 0 ? Math.round(totalAmount / allocCount * 100) / 100 : 0;

  return (
    <div className="space-y-5">
      {erpProgress.dialog}
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 md:gap-3">
          <a href="/bills" className="text-sm text-[#6b7280] hover:text-[#111827]">&larr; Bills</a>
          <span className="text-[#e5e7eb]">/</span>
          <h1 className="text-lg font-semibold text-[#111827]">{isNew ? "New Bill" : billNo}</h1>
          <Badge variant="secondary" className={
            status === "completed" ? "bg-green-100 text-green-700 border-transparent" : "bg-gray-100 text-gray-600 border-transparent"
          }>
            {status.charAt(0).toUpperCase() + status.slice(1)}
          </Badge>
          {acuRefNbr && (
            <Badge variant="outline" className="text-[10px]">ERP: {acuRefNbr}</Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isCompleted && (
            <>
              <Button onClick={() => handleSave()} disabled={saving} variant="outline" size="sm">
                {saving ? "Saving..." : "Save Draft"}
              </Button>
              <Button onClick={() => setConfirmOpen(true)} disabled={saving || confirming} className="bg-green-600 hover:bg-green-700 text-white" size="sm">
                Confirm
              </Button>
            </>
          )}
          {isCompleted && (
            <Button onClick={() => handleSave()} disabled={saving} variant="outline" size="sm">
              {saving ? "Saving..." : "Save Allocations"}
            </Button>
          )}
          {!isNew && !isCompleted && (
            <Button variant="ghost" size="sm" className="text-red-400 hover:text-red-600 hover:bg-red-50" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Header info */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Type *</Label>
            <Select value={type} onValueChange={(v) => setType((v ?? "Bill") as "Bill" | "Reimbursement")} disabled={allocOnlyEditable}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Bill">Bill</SelectItem>
                <SelectItem value="Reimbursement">Reimbursement</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Vendor *</Label>
            <Select value={vendorId} onValueChange={(v) => setVendorId(v ?? "")} disabled={allocOnlyEditable}>
              <SelectTrigger>
                <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                  {vendorId
                    ? (() => { const v = vendors.find((x) => x.id === vendorId); return v ? `${v.vendor} - ${v.vendor_name}` : null; })()
                    : <span className="text-muted-foreground">Select vendor...</span>}
                </span>
              </SelectTrigger>
              <SelectContent className="min-w-[320px]">
                {vendors.map((v) => (
                  <SelectItem key={v.id} value={v.id}>{v.vendor} - {v.vendor_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Date *</Label>
            {allocOnlyEditable ? (
              <Input value={date} disabled />
            ) : (
              <DatePicker value={date} onChange={setDate} />
            )}
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-[1fr_200px]">
          <div className="space-y-1.5">
            <Label>Description</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} disabled={allocOnlyEditable} placeholder="Auto from vendor (YYYY/MM replaced)" />
          </div>
          <div className="space-y-1.5">
            <Label>Allocation Rule</Label>
            <Select value={allocationRule} onValueChange={(v) => setAllocationRule((v ?? "booking") as "booking" | "pax")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="booking">By Booking</SelectItem>
                <SelectItem value="pax">By Pax</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        {/* Lines */}
        <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <Label>Lines</Label>
            <span className="text-xs text-[#6b7280]">Total: {totalAmount.toLocaleString()} PHP</span>
          </div>
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[2fr_1fr_2fr_auto] gap-2 items-start">
                <Select value={l.cost_type_id} onValueChange={(v) => updateLine(i, { cost_type_id: v ?? "" })} disabled={allocOnlyEditable}>
                  <SelectTrigger>
                    <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                      {l.cost_type_id
                        ? costTypes.find((x) => x.id === l.cost_type_id)?.cost_type
                        : <span className="text-muted-foreground">Cost Type...</span>}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {costTypes.map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.cost_type}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="Amount"
                  value={l.amount}
                  onChange={(e) => updateLine(i, { amount: e.target.value })}
                  disabled={allocOnlyEditable}
                />
                <Input
                  placeholder="Transaction description"
                  value={l.transaction_desc}
                  onChange={(e) => updateLine(i, { transaction_desc: e.target.value })}
                  disabled={allocOnlyEditable}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => removeLine(i)}
                  disabled={allocOnlyEditable || lines.length === 1}
                  className="text-red-400 hover:text-red-600"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
          {!allocOnlyEditable && (
            <Button variant="outline" size="sm" onClick={addLine} className="w-full">
              <Plus className="h-3.5 w-3.5 mr-1" /> Add line
            </Button>
          )}

          {/* Attachments */}
          <div key={`att-${id}`} className="space-y-1.5 pt-3 border-t border-[#f3f4f6]">
            <Label>Attachments</Label>
            <input
              type="file"
              multiple
              onChange={(e) => {
                const filesArr = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                if (filesArr.length === 0) return;
                const next = [...attachments, ...filesArr];
                setAttachments(next);
                // 選檔當下就先講, 不要等按了 Confirm 才擋
                const total = next.reduce((s, f) => s + f.size, 0);
                if (total > ATTACHMENT_MAX_TOTAL_BYTES) {
                  toast.warning(
                    `Attachments now total ${mb(total)}, over the ${mb(ATTACHMENT_MAX_TOTAL_BYTES)} limit. ` +
                    `Remove or compress some before confirming.`
                  );
                }
              }}
              className="block w-full text-xs text-[#6b7280] file:mr-3 file:rounded-md file:border-0 file:bg-[#74a2b4] file:px-3 file:py-1.5 file:text-white file:cursor-pointer hover:file:bg-[#628d9e]"
            />
            {attachments.length > 0 && (
              <ul className="space-y-1">
                {attachments.map((f, i) => (
                  <li key={i} className="flex items-center justify-between rounded bg-[#f9fafb] px-2 py-1 text-xs">
                    <span className="truncate">{f.name} <span className="text-[#9ca3af]">({Math.round(f.size / 1024)} KB)</span></span>
                    <button onClick={() => removeAttachment(i)} className="text-[#9ca3af] hover:text-red-500">
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {attachments.length > 0 && (
              <div className={`text-[11px] ${attachmentsTooLarge ? "text-red-600 font-medium" : "text-[#9ca3af]"}`}>
                Total {mb(attachmentsTotalBytes)} / {mb(ATTACHMENT_MAX_TOTAL_BYTES)}
                {attachmentsTooLarge && " — too large, remove or compress some files"}
              </div>
            )}
            {isCompleted && attachments.length > 0 && (
              <Button
                onClick={uploadAttachmentsToErp}
                disabled={uploadingFiles || attachmentsTooLarge}
                size="sm"
                className="w-full bg-[#74a2b4] hover:bg-[#628d9e] text-white"
              >
                {uploadingFiles ? "Uploading..." : `Upload ${attachments.length} file(s) to ERP`}
              </Button>
            )}
            <p className="text-[10px] text-[#9ca3af]">
              {isCompleted
                ? "Bill is completed; attachments will be sent to Acumatica when you click Upload to ERP."
                : "Files are kept in memory until you Confirm. Refresh will clear them."}
            </p>
          </div>
        </div>

        {/* Allocation panel */}
        <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <Label>Allocation Booking</Label>
            <span className="text-xs text-[#6b7280]">
              {allocCount} selected
              {allocCount > 0 && totalAmount > 0 && (
                allocationRule === "booking"
                  ? ` · ${perAlloc.toLocaleString()} PHP each (by booking)`
                  : ` · split by pax`
              )}
            </span>
          </div>
          <Input
            placeholder="Filter booking #, name..."
            value={bookingSearch}
            onChange={(e) => setBookingSearch(e.target.value)}
            className="text-sm"
          />
          {filteredBookings.length > 0 && (() => {
            const filteredIds = filteredBookings.map((b) => b.id);
            const allFilteredSelected = filteredIds.every((bid) => allocBookingIds.includes(bid));
            return (
              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    if (allFilteredSelected) {
                      setAllocBookingIds((prev) => prev.filter((bid) => !filteredIds.includes(bid)));
                    } else {
                      setAllocBookingIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
                    }
                  }}
                  className="rounded border border-[#d1d5db] px-2 py-1 text-[#374151] hover:bg-[#f3f4f6]"
                >
                  {allFilteredSelected ? "Deselect all (filtered)" : `Select all (${filteredBookings.length})`}
                </button>
                {allocCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setAllocBookingIds([])}
                    className="text-[#9ca3af] hover:text-red-500"
                  >
                    Clear
                  </button>
                )}
              </div>
            );
          })()}
          <div className="max-h-[400px] overflow-y-auto rounded-md border border-[#e5e7eb]">
            {filteredBookings.length === 0 ? (
              <p className="p-4 text-center text-xs text-[#9ca3af]">No bookings</p>
            ) : (
              <ul className="divide-y divide-[#f3f4f6]">
                {filteredBookings.map((b) => {
                  const checked = allocBookingIds.includes(b.id);
                  return (
                    <li key={b.id} className={`flex items-center gap-2 px-3 py-2 text-sm hover:bg-[#f9fafb] ${checked ? "bg-[#74a2b4]/10" : ""}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggleBooking(b.id)} />
                      <span className="font-medium">{b.booking_number}</span>
                      <span className="text-xs text-[#6b7280] truncate max-w-[140px]">
                        {b.representative_name || ""}
                      </span>
                      <span className="ml-auto text-xs text-[#9ca3af]">{b.start_date} ~ {b.end_date}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {isCompleted && (
            <p className="text-[11px] text-amber-600">
              Bill is completed; only Allocation Booking can still be modified (no ERP impact).
            </p>
          )}
        </div>
      </div>

      {/* Confirm Dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm Bill?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will push {lines.length} line(s) totaling <span className="font-semibold">{totalAmount.toLocaleString()} PHP</span> to ERP and mark it as Completed. ERP-related fields cannot be modified afterward (Allocation Booking remains editable).
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={confirming}>Cancel</Button>
            <Button onClick={handleConfirm} disabled={confirming} className="bg-green-600 hover:bg-green-700 text-white">
              {confirming ? "Confirming..." : "Confirm & Push to ERP"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {billNo}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">This action cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
