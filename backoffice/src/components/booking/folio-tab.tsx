"use client";

import { useEffect, useState, useCallback } from "react";
import { Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { erpFetch } from "@/lib/erp-fetch";
import { useErpProgress } from "@/components/erp-progress-dialog";
import { formatDateTime } from "@/lib/utils";
import { pickSeasonRows } from "@/lib/quote-data";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { useRole } from "@/components/role-provider";
import { useUserMap } from "@/lib/use-user-map";
import { can } from "@/lib/permissions";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";

interface FolioLine {
  id: string;
  type: string;
  amount: number;
  status: string;
  reference_number: string | null;
  description: string | null;
  // 這筆 folio line 對應的 ERP 單據號碼: payment 是 GL BatchNbr, refund 是 AP ReferenceNbr
  erp_ref_nbr: string | null;
  created_by: string | null;
  updated_by: string | null;
  posted_by: string | null;
  posted_at: string | null;
  created_at: string;
  updated_at: string | null;
  payment_date: string | null;
  transaction_codes: { code: string; name: string; type: string; debit_account: string | null; debit_subaccount: string | null; credit_account: string | null; credit_subaccount: string | null } | null;
  sales_remittances: { remittance_number: string } | null;
}

interface TransactionCode {
  id: string;
  code: string;
  name: string;
  type: string;
}

type ModalType = "payment" | "revenue" | "refund" | "discount" | null;

export function FolioTab({ booking, onRefresh: _onRefresh }: { booking: BookingData; onRefresh: () => void }) {
  const supabase = createClient();
  const role = useRole();
  const { nameOf } = useUserMap();
  const [lines, setLines] = useState<FolioLine[]>([]);
  const [txCodes, setTxCodes] = useState<TransactionCode[]>([]);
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
  const [reversingLine, setReversingLine] = useState<FolioLine | null>(null);
  const [reversing, setReversing] = useState(false);
  const [revenueRecognized, setRevenueRecognized] = useState(false);
  const erpProgress = useErpProgress();

  // Form state
  const [form, setForm] = useState({
    transaction_code_id: "",
    remittance_id: "",
    amount: "",
    reference_number: "",
    description: "",
    reason: "",
    payment_date: "",
  });

  const fetchFolio = useCallback(async () => {
    const { data } = await supabase
      .from("folio_lines")
      .select("*, transaction_code_id, remittance_id, transaction_codes(code, name, type, debit_account, debit_subaccount, credit_account, credit_subaccount), sales_remittances(remittance_number)")
      .eq("booking_id", booking.id)
      .order("created_at", { ascending: false });
    setLines((data as unknown as FolioLine[]) || []);
    setFetchDone(true);
  }, [booking.id]);

  useEffect(() => {
    // 並行撈所有初始資料 (取代原本各跑各的 .then)
    (async () => {
      const [, txP, guestP, priceP] = await Promise.all([
        fetchFolio(),
        supabase.from("transaction_codes").select("id, code, name, type").eq("active", true).order("code"),
        // Count ALL guests (incl. cancelled) — cancellations are handled as folio revenue adjustments,
        // not by shrinking the billing pax basis. Matches items-section.tsx totalPax logic.
        supabase.from("guests").select("id").eq("booking_id", booking.id),
        booking.tour_type_id && booking.start_date
          ? supabase
              .from("service_item_prices")
              .select("unit_price, tier_min, tier_max, effective_from")
              .eq("tour_type_id", booking.tour_type_id)
              .order("tier_min", { ascending: false })
          : Promise.resolve({ data: [] }),
      ]);
      setTxCodes(txP.data || []);
      // 優先用 booking 上填的報價人數 (pax); 沒填才退回用實際旅客數
      const pax = (booking as any).pax ?? (guestP.data?.length || 0);
      setActivePax(pax);
      // 依出發日的「月份→季節」挑價 (不看年份, 永久有效); 全年價當 fallback
      const month = booking.start_date ? new Date(booking.start_date).getMonth() + 1 : 1;
      const paxRows = (priceP.data || []).filter((p: any) =>
        (p.tier_min ?? 0) <= pax && (p.tier_max == null || p.tier_max >= pax)
      );
      const matchingPrice = pickSeasonRows(paxRows, month)[0] || (priceP.data || [])[0];
      if (matchingPrice) setPriceTier(matchingPrice);
    })();

    supabase.from("gl_entries").select("id").like("description", `%${booking.booking_number}%Revenue%`).limit(1)
      .then(({ data }) => setRevenueRecognized((data?.length ?? 0) > 0));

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
    setForm({ transaction_code_id: "", remittance_id: "", amount: "", reference_number: "", description: "", reason: "", payment_date: new Date().toISOString().slice(0, 10) });
    setSuggestedHint(null);
  }

  async function openModal(type: ModalType) {
    resetForm();
    setEditingLineId(null);
    setModalKey((k) => k + 1);
    setModalType(type);

    // Pre-select transaction code based on modal type
    if (type === "revenue" || type === "discount") {
      const defaultCode = txCodes.find((c) => c.type === "revenue");
      if (defaultCode) setForm((p) => ({ ...p, transaction_code_id: defaultCode.id }));
    }
    if (type === "refund") {
      const defaultCode = txCodes.find((c) => c.type === "refund");
      if (defaultCode) setForm((p) => ({ ...p, transaction_code_id: defaultCode.id }));
    }

    // 用 mount 時 cache 的 priceTier, 不再重撈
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
    if (modalType === "payment" && !form.reference_number?.trim()) {
      toast.error("Payment Ref is required"); return;
    }
    if (modalType === "payment" && !form.payment_date) {
      toast.error("Payment Date is required"); return;
    }
    if (modalType === "payment" && form.reference_number?.includes("28553")) {
      toast.error("Reference No. cannot contain '28553'");
      return;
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
    if (modalType === "discount" && form.reason) {
      description = `[DISCOUNT: ${form.reason}]${form.description ? ` ${form.description}` : ""}`;
    }

    const isPaymentOrRefund = modalType === "payment" || modalType === "refund";
    const payload = {
      type: modalType === "refund" ? "refund" : modalType === "discount" ? "revenue" : modalType!,
      amount: (modalType === "refund" || modalType === "discount") ? -Math.abs(amount) : amount,
      status: isPaymentOrRefund ? "on_hold" : "posted",
      posted_at: isPaymentOrRefund ? null : new Date().toISOString(),
      transaction_code_id: form.transaction_code_id,
      remittance_id: form.remittance_id || null,
      reference_number: form.reference_number || null,
      description: description || null,
      payment_date: (modalType === "payment" || modalType === "refund") ? (form.payment_date || null) : null,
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

  // ERP 過帳失敗時把 folio line 還原成原本的狀態.
  // 不還原的話: 列表顯示 Posted, 但 ERP 裡根本沒有這筆, 重整後完全看不出失敗過.
  // 註: 已經建好的 gl_entries / accounts_payable 留著不動 (status 仍是 pending = 尚未進 ERP),
  //     重試會另外開一筆新的, 舊的那筆要人工清掉.
  async function rollbackFolioLine(line: FolioLine) {
    const { error } = await supabase
      .from("folio_lines")
      .update({ status: line.status, posted_at: line.posted_at })
      .eq("id", line.id);
    if (error) toast.error(`Rollback failed: ${error.message} — please fix this line manually`);
  }

  async function handleConfirmPost(line: FolioLine) {
    const isPayment = line.type === "payment";
    const isRefund  = line.type === "refund";

    // 只有 payment / refund 會跑長鏈 (含 Acumatica push), 才開 progress dialog
    if (isPayment) {
      erpProgress.start(["Posting folio line", "Creating GL entry", "Syncing to Acumatica ERP"]);
    } else if (isRefund) {
      erpProgress.start(["Posting folio line", "Creating AP record", "Syncing to Acumatica ERP"]);
    }

    // 這條鏈原本完全沒接例外: 網路斷線 / 回應不是 JSON 就直接 throw 出去,
    // dialog 會卡在 running 一直轉, 而且 running 狀態沒有關閉鈕可以按, 只能重整頁面.
    try {
      await confirmPostChain(line, isPayment, isRefund);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (isPayment || isRefund) {
        await rollbackFolioLine(line);
        erpProgress.fail(`ERP sync failed: ${msg}`);
      } else {
        toast.error(msg);
      }
    }
    fetchFolio();
  }

  async function confirmPostChain(line: FolioLine, isPayment: boolean, isRefund: boolean) {
    // Step 0: post folio line
    const { error } = await supabase
      .from("folio_lines")
      .update({ status: "posted", posted_at: new Date().toISOString() })
      .eq("id", line.id);
    if (error) {
      if (isPayment || isRefund) erpProgress.fail(`Folio update failed: ${error.message}`);
      else toast.error(error.message);
      return;
    }
    if (isPayment || isRefund) erpProgress.next();

    // Payment confirmed → create GL entry + push
    if (isPayment) {
      const paymentDate = line.payment_date || new Date().toISOString().slice(0, 10);
      const txName = line.transaction_codes?.name || "";
      const description = `${booking.booking_number} ${paymentDate} Remittance`;
      const txDesc = `${booking.booking_number} ${paymentDate} ${txName}`;
      const amount = Math.abs(Number(line.amount));

      // Step 1: GL entry + lines
      const { data: glData, error: glError } = await supabase
        .from("gl_entries")
        .insert({
          module: "GL",
          branch: "ENGO",
          date: paymentDate,
          description,
          approval_type: "General",
          source: "individual",
          status: "pending",
        })
        .select("id")
        .single();
      if (glError || !glData) {
        await rollbackFolioLine(line);
        erpProgress.fail(`GL creation failed: ${glError?.message ?? "unknown"}`);
        return;
      }
      const glLines = [
        {
          gl_id: glData.id, branch: "ENGO",
          account: line.transaction_codes?.debit_account || "",
          sub_account: line.transaction_codes?.debit_subaccount || "",
          debit_amount: amount, credit_amount: null,
          transaction_desc: txDesc, folio_line_id: line.id,
        },
        {
          gl_id: glData.id, branch: "ENGO",
          account: line.transaction_codes?.credit_account || "",
          sub_account: line.transaction_codes?.credit_subaccount || "",
          debit_amount: null, credit_amount: amount,
          transaction_desc: txDesc, folio_line_id: line.id,
        },
      ];
      await supabase.from("gl_entry_lines").insert(glLines);
      erpProgress.next();

      // Step 2: ERP push
      const erpRes = await erpFetch("/api/erp/gl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: paymentDate,
          description,
          lines: glLines.map((l) => ({
            account: l.account,
            sub_account: l.sub_account,
            debit_amount: l.debit_amount,
            credit_amount: l.credit_amount,
            transaction_desc: l.transaction_desc,
          })),
        }),
      });
      const erpData = await erpRes.json();
      if (!erpData.success) {
        await rollbackFolioLine(line);
        erpProgress.fail(`ERP sync failed: ${erpData.error}`);
      } else {
        // 傳票號碼存兩份:
        //   folio_lines.erp_ref_nbr  — 這筆 line 對應的 ERP 單據號碼, Folio 面板和對帳表直接讀這欄
        //                              (退款本來就是這樣存 AP ref, 付款改成一致)
        //   gl_entries.erp_batch_nbr — GL 分錄自己的號碼, 收入認列那種沒有單一 folio line 的也用得到
        // 兩邊都要接 error: 之前 gl_entries 那邊沒接, 而那個欄位根本不存在, 靜默失敗了一路.
        if (erpData.batchNbr) {
          const [{ error: lineNbrError }, { error: glNbrError }] = await Promise.all([
            supabase.from("folio_lines").update({ erp_ref_nbr: erpData.batchNbr }).eq("id", line.id),
            supabase.from("gl_entries").update({ erp_batch_nbr: erpData.batchNbr }).eq("id", glData.id),
          ]);
          // 寫不進去不影響 ERP (傳票已經建好了), 但畫面上看不到號碼, 所以要講出來
          const nbrError = lineNbrError ?? glNbrError;
          if (nbrError) toast.warning(`Posted to ERP (${erpData.batchNbr}) but could not save the voucher number: ${nbrError.message}`);
        }
        const nbr = erpData.batchNbr ? ` (${erpData.batchNbr})` : "";
        // 傳票建好了但 release hold 被擋 (最常見是期間已關帳). 不算失敗 — 單確實在 ERP 裡,
        // 不能讓使用者重試 (會變兩張), 但要講清楚還沒過帳.
        if (erpData.releaseError) {
          erpProgress.warn(`Created${nbr} but still ON HOLD in Acumatica — ${erpData.releaseError}`);
        } else {
          erpProgress.success(`Synced to ERP${nbr}`);
        }
      }
    }

    // Refund confirmed → create AP + push
    if (isRefund) {
      const cleanDescription = (line.description || "").replace(/^\[REFUND Reason: [^\]]*\]\s*/, "");
      const combined = [booking.booking_number, line.reference_number, cleanDescription].filter(Boolean).join(" ").trim();
      const billDescription = combined || `Cancel Refund ${booking.booking_number}`;
      const lineDescription = billDescription;
      const unitCost = Math.abs(Number(line.amount));
      const today = new Date().toISOString().slice(0, 10);

      // Step 1: AP record + lines
      const { data: apData, error: apError } = await supabase
        .from("accounts_payable")
        .insert({
          type: "Bill",
          vendor: "ENGO-GROUP",
          date: today,
          vendor_ref: "Refund",
          description: billDescription,
          request_category: "OP - El Nido Go",
          payment_or_liquidation: "Payment Request",
          booking_id: booking.id,
          folio_line_id: line.id,
          status: "pending",
        })
        .select("id")
        .single();
      if (apError || !apData) {
        await rollbackFolioLine(line);
        erpProgress.fail(`AP creation failed: ${apError?.message ?? "unknown"}`);
        return;
      }
      const apLine = {
        ap_id: apData.id, branch: "ENGO",
        transaction_desc: lineDescription,
        account: "20500", sub_account: "000000000",
        quantity: 1, unit_cost: unitCost, amount: unitCost,
        financial_branch: "ENGO", cash_account: "ENL-TWD-E",
      };
      await supabase.from("accounts_payable_lines").insert(apLine);
      erpProgress.next();

      // Step 2: ERP push
      const erpRes = await erpFetch("/api/erp/ap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendor: "ENGO-GROUP",
          vendor_ref: "Refund",
          date: today,
          description: billDescription,
          financial_branch: "ENGO",
          cash_account: "ENL-TWD-E",
          lines: [{
            account: apLine.account,
            sub_account: apLine.sub_account,
            quantity: apLine.quantity,
            unit_cost: apLine.unit_cost,
            amount: apLine.amount,
            transaction_desc: apLine.transaction_desc,
          }],
        }),
      });
      const erpData = await erpRes.json();
      if (!erpData.success) {
        await rollbackFolioLine(line);
        erpProgress.fail(`ERP sync failed: ${erpData.error}`);
      } else {
        // 把 ERP AP ref 寫回 folio_line, 供對賬表的退款列顯示傳票號碼
        if (erpData.refNbr) {
          await supabase.from("folio_lines").update({ erp_ref_nbr: erpData.refNbr }).eq("id", line.id);
        }
        // AP (Bill) 停在 on hold 是可接受的, 由人工在 Acumatica 放行, 所以這裡不檢查 release
        erpProgress.success(`Synced to ERP${erpData.refNbr ? ` (${erpData.refNbr})` : ""}`);
      }
    }

    if (!isPayment && !isRefund) {
      toast.success("Posted");
    }
  }

  async function handleReverse(line: FolioLine) {
    setReversing(true);
    erpProgress.start(["Reversing folio line", "Creating reversing GL entry", "Syncing to Acumatica ERP"]);

    // 同 handleConfirmPost: 原本沒接例外, 而且 ERP 失敗時 status 已經是 reversed 不會還原
    try {
      await reverseChain(line);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      await rollbackFolioLine(line);
      erpProgress.fail(`ERP sync failed: ${msg}`);
    }
    setReversing(false);
    setReversingLine(null);
    fetchFolio();
  }

  async function reverseChain(line: FolioLine) {
    const { error } = await supabase
      .from("folio_lines")
      .update({ status: "reversed" })
      .eq("id", line.id);
    if (error) {
      erpProgress.fail(`Folio update failed: ${error.message}`);
      return;
    }
    erpProgress.next();

    const paymentDate = line.payment_date || new Date().toISOString().slice(0, 10);
    const description = `${booking.booking_number} ${paymentDate} Reversal`;
    const txDesc = `${booking.booking_number} ${paymentDate} Reversal`;
    const amount = Math.abs(Number(line.amount));

    const { data: glData, error: glError } = await supabase
      .from("gl_entries")
      .insert({ module: "GL", branch: "ENGO", date: paymentDate, description, approval_type: "General", source: "individual", status: "pending" })
      .select("id")
      .single();

    if (glError || !glData) {
      await rollbackFolioLine(line);
      erpProgress.fail(`GL creation failed: ${glError?.message ?? "unknown"}`);
    } else {
      // Flip: original Dr debit_account / Cr credit_account → reversal flips it
      const glLines = [
        { gl_id: glData.id, branch: "ENGO", account: line.transaction_codes?.credit_account || "", sub_account: line.transaction_codes?.credit_subaccount || "", debit_amount: amount, credit_amount: null, transaction_desc: txDesc },
        { gl_id: glData.id, branch: "ENGO", account: line.transaction_codes?.debit_account || "", sub_account: line.transaction_codes?.debit_subaccount || "", debit_amount: null, credit_amount: amount, transaction_desc: txDesc },
      ];
      await supabase.from("gl_entry_lines").insert(glLines);
      erpProgress.next();

      const erpRes = await erpFetch("/api/erp/gl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: paymentDate,
          description,
          lines: glLines.map((l) => ({
            account: l.account,
            sub_account: l.sub_account,
            debit_amount: l.debit_amount,
            credit_amount: l.credit_amount,
            transaction_desc: l.transaction_desc,
          })),
        }),
      });
      const erpData = await erpRes.json();
      if (!erpData.success) {
        await rollbackFolioLine(line);
        erpProgress.fail(`ERP sync failed: ${erpData.error}`);
      } else {
        const nbr = erpData.batchNbr ? ` (${erpData.batchNbr})` : "";
        if (erpData.releaseError) {
          erpProgress.warn(`Reversed${nbr} but still ON HOLD in Acumatica — ${erpData.releaseError}`);
        } else {
          erpProgress.success(`Reversed${nbr}`);
        }
      }
    }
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
      payment_date: line.payment_date || new Date().toISOString().slice(0, 10),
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

  const paymentCodes = txCodes.filter((c) => c.type === "remittance-prepay" || c.type === "remittance-final");
  const revenueCodes = txCodes.filter((c) => c.type === "revenue");
  const refundCodes = txCodes.filter((c) => c.type === "refund");

  function renderLine(line: FolioLine) {
    return (
      <div
        key={line.id}
        className={`flex items-start justify-between rounded-lg border p-3 ${
          line.status === "void"
            ? "border-red-200 bg-red-50/50 opacity-60"
            : line.status === "reversed"
              ? "border-gray-200 bg-gray-50/50 opacity-60"
              : line.status === "on_hold" || line.status === "pending"
                ? "border-amber-200 bg-amber-50/50"
                : "border-[#e5e7eb] bg-white"
        }`}
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">
              {line.transaction_codes?.code || "N/A"}
            </span>
            {line.status === "on_hold" && (
              <Badge className="text-[10px] bg-amber-100 text-amber-700 border-amber-300">On hold</Badge>
            )}
            {line.status === "pending" && (
              <Badge variant="outline" className="text-[10px]">pending</Badge>
            )}
            {line.status === "posted" && (line.type === "payment" || line.type === "refund") && (
              <Badge variant="default" className="text-[10px]">posted</Badge>
            )}
            {line.status === "reversed" && (
              <Badge className="text-[10px] bg-gray-100 text-gray-500 border-gray-300">Reversed</Badge>
            )}
            {line.status === "void" && (
              <Badge variant="destructive" className="text-[10px]">void</Badge>
            )}
            {line.type === "refund" && (
              <Badge variant="destructive" className="text-[10px]">Refund</Badge>
            )}
            {line.type === "revenue" && Number(line.amount) < 0 && (
              <Badge className="text-[10px] bg-orange-100 text-orange-700 border-orange-200">Discount</Badge>
            )}
          </div>
          <div className="text-xs text-[#6b7280]">
            {line.type !== "refund" && line.transaction_codes?.name}
            {line.reference_number && (
              <span className={line.type !== "refund" ? "ml-2" : ""}>
                {line.type === "refund" ? "Refund Name" : "Ref"}: {line.reference_number}
              </span>
            )}
            {/* ERP 單據號碼. payment = GL BatchNbr, refund = AP ReferenceNbr */}
            {line.erp_ref_nbr && (
              <span className="ml-2 font-mono text-[#374151]">傳票: {line.erp_ref_nbr}</span>
            )}
          </div>
          {line.description && <div className="text-xs text-[#9ca3af]">{line.description}</div>}
          <div className="text-[10px] text-[#9ca3af]">
            {(line.type === "payment" || line.type === "refund") && line.payment_date && (
              <span className="mr-2">Payment Date: {line.payment_date}</span>
            )}
            Created {formatDateTime(line.created_at)}
            {nameOf(line.created_by) && <span> by {nameOf(line.created_by)}</span>}
            {line.sales_remittances && <span className="ml-2">SR: {line.sales_remittances.remittance_number}</span>}
          </div>
          {line.updated_at && line.updated_at !== line.created_at && (
            <div className="text-[10px] text-[#9ca3af]">
              Last modified {formatDateTime(line.updated_at)}
              {nameOf(line.updated_by) && <span> by {nameOf(line.updated_by)}</span>}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-1.5">
            <span className={`text-sm font-semibold ${Number(line.amount) < 0 ? "text-red-600" : "text-[#111827]"}`}>
              {Number(line.amount) < 0 ? "-" : ""}{Math.abs(Number(line.amount)).toLocaleString()}
            </span>
            {line.status !== "void" && line.status !== "reversed" &&
              (line.status !== "posted" || (line.type === "revenue" && !revenueRecognized)) && (
              <button onClick={() => openEdit(line)} className="rounded p-0.5 text-[#9ca3af] hover:text-[#374151] hover:bg-[#f3f4f6]">
                <Pencil className="h-3 w-3" />
              </button>
            )}
          </div>
          {line.status === "on_hold" && can(role, "folio.confirm") && (
            <div className="flex gap-1">
              <button onClick={() => handleConfirmPost(line)} className="rounded bg-green-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-green-700">
                Confirm
              </button>
              <button onClick={() => handleVoid(line)} className="rounded bg-red-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-red-600">
                Void
              </button>
            </div>
          )}
          {line.status === "on_hold" && !can(role, "folio.confirm") && (
            <span className="text-[10px] text-[#9ca3af]">等待會計確認</span>
          )}
          {line.status === "pending" && can(role, "folio.confirm") && (
            <div className="flex gap-1">
              <button onClick={() => handleConfirmPost(line)} className="rounded bg-green-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-green-700">
                Post
              </button>
              <button onClick={() => handleVoid(line)} className="rounded bg-red-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-red-600">
                Void
              </button>
            </div>
          )}
          {line.status === "posted" && line.type === "payment" && !revenueRecognized && can(role, "folio.void") && (
            <button onClick={() => setReversingLine(line)} className="rounded px-2 py-0.5 text-[10px] font-medium text-[#9ca3af] hover:text-orange-600 hover:bg-orange-50">
              Reverse
            </button>
          )}
          {line.status === "posted" && line.type !== "payment" && line.type !== "refund" && can(role, "folio.void") && (
            <button onClick={() => handleVoid(line)} className="rounded px-2 py-0.5 text-[10px] font-medium text-[#9ca3af] hover:text-red-600 hover:bg-red-50">
              Void
            </button>
          )}
          {line.status === "void" && can(role, "folio.void") && (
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
      {erpProgress.dialog}
      {/* Summary bar */}
      <div className="flex items-center gap-6 rounded-xl border border-[#e5e7eb] bg-white px-5 py-3 shadow-sm shadow-black/[0.03]">
        <div>
          <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Revenue</div>
          <div className="text-lg font-semibold text-[#111827] text-center">{totalRevenue.toLocaleString()}</div>
        </div>
        <div className="text-xl text-[#e5e7eb]">-</div>
        <div>
          <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Sales Remittance</div>
          <div className="text-lg font-semibold text-[#111827] text-center">{totalPayment.toLocaleString()}</div>
        </div>
        <div className="text-xl text-[#e5e7eb]">=</div>
        <div>
          <div className="text-[11px] font-medium uppercase text-[#9ca3af]">Balance</div>
          <div className={`text-lg font-semibold text-center ${balance > 0 ? "text-amber-600" : balance < 0 ? "text-red-600" : "text-green-600"}`}>
            {balance.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Two columns */}
      <div className="grid gap-5 md:grid-cols-2">
        {/* Left: Revenue */}
        <div className="rounded-xl border border-[#e5e7eb] bg-[#fafafa] shadow-sm shadow-black/[0.03]">
          <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
            <div className="flex items-baseline gap-2">
              <h3 className="text-sm font-semibold text-[#111827]">Revenue</h3>
              {/* 收入認列的 GL BatchNbr — 認列成功後才有值 */}
              {booking.revenue_erp_ref_nbr && (
                <span className="font-mono text-[11px] text-[#6b7280]">傳票: {booking.revenue_erp_ref_nbr}</span>
              )}
            </div>
            {booking.status !== "completed" && (
              <div className="flex gap-2">
                <button onClick={handleSyncItems} className="rounded-md border border-[#d1d5db] px-3 py-1 text-xs font-medium text-[#6b7280] hover:bg-[#f3f4f6]">
                  ↑ Sync Items
                </button>
                <button onClick={() => openModal("revenue")} className="rounded-md bg-[#74a2b4] px-3 py-1 text-xs font-medium text-white hover:bg-[#628d9e]">
                  + Revenue
                </button>
                <button onClick={() => openModal("discount")} className="rounded-md border border-orange-300 px-3 py-1 text-xs font-medium text-orange-600 hover:bg-orange-50">
                  + Discount
                </button>
              </div>
            )}
          </div>
          <div className="space-y-2 p-4">
            {revenueLines.length === 0 ? (
              <p className="text-center text-xs text-[#9ca3af]">No revenue entries</p>
            ) : revenueLines.map(renderLine)}
          </div>
        </div>

        {/* Right: Sales Remittance */}
        <div className="rounded-xl border border-[#e5e7eb] bg-[#fafafa] shadow-sm shadow-black/[0.03]">
          <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
            <h3 className="text-sm font-semibold text-[#111827]">Sales Remittance</h3>
            {booking.status !== "completed" && (
              <div className="flex gap-2">
                <button onClick={() => openModal("payment")} className="rounded-md bg-[#74a2b4] px-3 py-1 text-xs font-medium text-white hover:bg-[#628d9e]">
                  + Remittance
                </button>
                <button onClick={() => openModal("refund")} className="rounded-md border border-red-300 px-3 py-1 text-xs font-medium text-red-600 hover:bg-red-50">
                  + Refund
                </button>
              </div>
            )}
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
              ? `Edit ${modalType === "payment" ? "Remittance" : modalType === "revenue" ? "Revenue" : modalType === "discount" ? "Discount" : "Refund"}`
              : modalType === "payment" ? "Add Remittance" : modalType === "revenue" ? "Add Revenue" : modalType === "discount" ? "Add Discount" : "Add Refund"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>{modalType === "refund" ? "Payment Type *" : modalType === "payment" ? "Payment Type *" : "Revenue Code *"}</Label>
              <Select value={form.transaction_code_id} onValueChange={(v) => setForm((p) => ({ ...p, transaction_code_id: v ?? "" }))}>
                <SelectTrigger>
                  <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                    {form.transaction_code_id
                      ? (() => { const c = txCodes.find((x) => x.id === form.transaction_code_id); return c ? `${c.code} - ${c.name}` : null; })()
                      : <span className="text-muted-foreground">Select...</span>}
                  </span>
                </SelectTrigger>
                <SelectContent className="min-w-[320px]">
                  {(modalType === "payment" ? paymentCodes : modalType === "refund" ? refundCodes : revenueCodes).map((c) => (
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
              <Label>{modalType === "refund" ? "Refund Name" : `Reference No.${modalType === "payment" ? " *" : ""}`}</Label>
              <Input value={form.reference_number} onChange={(e) => setForm((p) => ({ ...p, reference_number: e.target.value }))} placeholder={modalType === "refund" ? "Refund name" : "Check #, auth code, etc."} />
            </div>
            <div className="space-y-1.5">
              <Label>{modalType === "refund" ? "Refund Information" : "Description"}</Label>
              <Input value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} placeholder={modalType === "refund" ? "Bank information" : ""} />
            </div>
            {(modalType === "payment" || modalType === "refund") && (
              <div className="space-y-1.5">
                <Label>Payment Date{modalType === "payment" ? " *" : ""}</Label>
                <DatePicker value={form.payment_date} onChange={(v) => setForm((p) => ({ ...p, payment_date: v }))} />
              </div>
            )}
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

      {/* Reverse Confirmation Dialog */}
      <Dialog open={!!reversingLine} onOpenChange={(open) => { if (!open && !reversing) setReversingLine(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Reverse Payment?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will reverse the payment of <span className="font-semibold">{reversingLine ? Math.abs(Number(reversingLine.amount)).toLocaleString() : ""}</span> and create an offsetting GL entry in the ERP. This cannot be undone.
          </p>
          <DialogFooter>
            <button onClick={() => setReversingLine(null)} disabled={reversing} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6] disabled:opacity-50">
              Cancel
            </button>
            <button
              onClick={() => reversingLine && handleReverse(reversingLine)}
              disabled={reversing}
              className="rounded-md bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {reversing ? "Reversing..." : "Confirm Reverse"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
