"use client";

import readXlsxFile from "read-excel-file";
import { useEffect, useState, useCallback, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { erpFetch } from "@/lib/erp-fetch";
import { useErpProgress } from "@/components/erp-progress-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { DatePicker } from "@/components/ui/date-picker";
import { formatDateTime } from "@/lib/utils";
import { useUserMap } from "@/lib/use-user-map";
import { toast } from "sonner";

interface RemittanceLine {
  id: string;
  booking_id: string;
  type: string;
  amount: number;
  status: string;
  reference_number: string | null;
  description: string | null;
  erp_ref_nbr: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
  updated_by: string | null;
  payment_date: string | null;
  bookings: { booking_number: string; start_date: string; end_date: string } | null;
  transaction_codes: { code: string; name: string; type: string; debit_account: string | null; debit_subaccount: string | null; credit_account: string | null; credit_subaccount: string | null } | null;
}

export function SalesRemittanceTab() {
  const supabase = createClient();
  const erpProgress = useErpProgress();
  const { nameOf } = useUserMap();
  const [lines, setLines] = useState<RemittanceLine[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [bookingNo, setBookingNo] = useState("");
  const [txType, setTxType] = useState("all");
  const [statusFilter, setStatusFilter] = useState("on_hold");

  // Excel & matching
  const [excelRows, setExcelRows] = useState<Record<string, unknown>[]>([]);
  const [excelFileName, setExcelFileName] = useState("");
  const [_matchedIds, setMatchedIds] = useState<Set<string>>(new Set());
  const [unmatchedIds, setUnmatchedIds] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);


  const fetchData = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from("folio_lines")
      .select("id, booking_id, type, amount, status, reference_number, description, erp_ref_nbr, created_at, created_by, updated_at, updated_by, payment_date, bookings(booking_number, start_date, end_date), transaction_codes(code, name, type, debit_account, debit_subaccount, credit_account, credit_subaccount)")
      .in("type", ["payment", "refund"])
      .order("created_at", { ascending: false });

    const rows = (data as unknown as RemittanceLine[]) || [];
    setLines(rows);
    setLoading(false);
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  function applyFilters(data: RemittanceLine[]) {
    return data.filter((l) => {
      const dateKey = l.payment_date || l.created_at.slice(0, 10);
      if (startDate && dateKey < startDate) return false;
      if (endDate && dateKey > endDate) return false;
      if (bookingNo && !l.bookings?.booking_number.toLowerCase().includes(bookingNo.toLowerCase())) return false;
      if (txType !== "all") {
        if (txType === "refund") {
          if (l.type !== "refund" && l.transaction_codes?.type !== "refund") return false;
        } else {
          if (l.transaction_codes?.type !== txType) return false;
        }
      }
      if (statusFilter !== "all" && l.status !== statusFilter) return false;
      return true;
    });
  }

  const isVoided = (l: RemittanceLine) => l.status === "void" || l.status === "reversed";

  // 每列金額與總額共用同一套口徑, 這樣列出來的數字加起來才等於下方總額:
  //   「只看 Refund」→ 取絕對值 (整欄都是退款, 總額顯示正數比較好看)
  //   其餘檢視       → 帶號金額 (退款是負數, 自動扣抵, 跟 Folio 一致)
  const signedAmount = (l: RemittanceLine) =>
    txType === "refund" ? Math.abs(Number(l.amount)) : Number(l.amount);

  const filtered = applyFilters(lines);
  // 總金額: 排除作廢/沖銷的行 (它們仍列在表上, 但不計入).
  const total = filtered.filter((l) => !isVoided(l)).reduce((sum, l) => sum + signedAmount(l), 0);
  // 列出但不計入總額的筆數. Status 選 all 以外的值時, 作廢行已被 applyFilters 濾掉, 所以會是 0.
  const voidedCount = filtered.filter(isVoided).length;

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      // read-excel-file 直接吃 File, 回傳 (string|number|boolean|Date|null)[][]
      const rawRows = (await readXlsxFile(file)) as unknown[][];

      // 找實際表頭列 (同時含「存」跟「對方銀行」)
      let headerIdx = -1;
      for (let i = 0; i < rawRows.length; i++) {
        const row = rawRows[i].map((c) => String(c ?? ""));
        if (row.some((c) => c.includes("對方銀行")) && row.some((c) => c === "存")) {
          headerIdx = i;
          break;
        }
      }

      if (headerIdx === -1) {
        toast.error("找不到表頭列，請確認 Excel 內有「存」及「對方銀行代碼/帳號」欄位");
        return;
      }

      const headers = rawRows[headerIdx].map((c) => String(c ?? ""));
      const dataRows = rawRows.slice(headerIdx + 1)
        .filter((row) => row.some((c) => c !== undefined && c !== null && c !== ""))
        .map((row) => {
          const obj: Record<string, unknown> = {};
          headers.forEach((h, i) => { obj[h] = row[i]; });
          return obj;
        });

      setExcelRows(dataRows);
      setExcelFileName(file.name);
      setMatchedIds(new Set());
      setUnmatchedIds(new Set());
      toast.success(`Loaded ${dataRows.length} rows from ${file.name}`);
    } catch (e) {
      console.error("[sales-remittance] Excel parse failed:", e);
      toast.error("Failed to read Excel file");
    }
    e.target.value = "";
  }

  async function handleCheck() {
    if (excelRows.length === 0) { toast.error("Please upload Excel file first"); return; }
    setChecking(true);

    const newMatched = new Set<string>();
    const newUnmatched = new Set<string>();
    const usedExcelIndices = new Set<number>();
    const onHoldLines = lines.filter((l) => l.status === "on_hold" && l.type !== "refund");

    for (const line of onHoldLines) {
      const ref = line.reference_number;
      const amt = Math.abs(Number(line.amount));

      let matchedIdx = -1;
      for (let i = 0; i < excelRows.length; i++) {
        if (usedExcelIndices.has(i)) continue; // 已被其他 line 認領，跳過
        const row = excelRows[i];
        const bankKey = Object.keys(row).find((k) => k.includes("對方銀行") || k.includes("帳號"));
        const depositKey = Object.keys(row).find((k) => k === "存" || k.includes("存入") || k.includes("貸方"));
        if (!bankKey || !depositKey) continue;
        const rawBank = String(row[bankKey] ?? "");
        const accPart = rawBank.includes("/") ? rawBank.split("/").pop()! : rawBank;
        const last5 = accPart.replace(/\s/g, "").slice(-5);
        const rawDeposit = row[depositKey];
        const deposit = typeof rawDeposit === "number"
          ? rawDeposit
          : Number(String(rawDeposit ?? "0").replace(/,/g, ""));
        if (ref && last5 === ref && Math.abs(deposit - amt) < 1) {
          matchedIdx = i;
          break;
        }
      }

      if (matchedIdx !== -1) {
        usedExcelIndices.add(matchedIdx); // 標記為已使用
        newMatched.add(line.id);
      } else {
        newUnmatched.add(line.id);
      }
    }

    setMatchedIds(newMatched);
    setUnmatchedIds(newUnmatched);

    if (newMatched.size > 0) {
      erpProgress.start([
        `Posting ${newMatched.size} matched line(s)`,
        "Creating batch GL entry",
        "Syncing to Acumatica ERP",
      ]);
      const matchedLines = onHoldLines.filter((l) => newMatched.has(l.id));
      const { error } = await supabase
        .from("folio_lines")
        .update({ status: "posted", posted_at: new Date().toISOString() })
        .in("id", [...newMatched]);
      if (error) {
        erpProgress.fail(error.message);
        setChecking(false);
        return;
      }
      erpProgress.next();

      // 原本沒接例外, 而且 ERP 失敗時這些 folio line 已經是 posted 不會還原
      try {
        await pushBatchGl(matchedLines, newMatched, newUnmatched);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        await rollbackFolioLines([...newMatched]);
        erpProgress.fail(`ERP sync failed: ${msg}`);
      }
      fetchData();
    } else {
      toast.info(`No matches found. ${onHoldLines.length} item(s) need manual review.`);
    }
    setChecking(false);
  }

  // ERP 過帳失敗時把這批 folio line 還原成 on_hold.
  // 不還原的話: 對賬表顯示 Posted, 但 ERP 裡沒有對應傳票, 重整後看不出失敗過.
  // 這些 line 進來時本來就是 on_hold (posted_at 為 null), 所以直接還原成那個狀態.
  async function rollbackFolioLines(ids: string[]) {
    const { error } = await supabase
      .from("folio_lines")
      .update({ status: "on_hold", posted_at: null })
      .in("id", ids);
    if (error) toast.error(`Rollback failed: ${error.message} — please fix these lines manually`);
  }

  async function pushBatchGl(matchedLines: RemittanceLine[], newMatched: Set<string>, newUnmatched: Set<string>) {
      // Situation B: batch GL entry
      const paymentDates = matchedLines
        .map((l) => l.payment_date || l.created_at.slice(0, 10))
        .sort();
      const earliestDate = paymentDates[0];
      const latestDate = paymentDates[paymentDates.length - 1];
      const description = earliestDate === latestDate
        ? `${earliestDate} Remittance`
        : `${earliestDate} to ${latestDate} Remittance`;

      const { data: glData } = await supabase
        .from("gl_entries")
        .insert({
          module: "GL",
          branch: "ENGO",
          date: latestDate,
          description,
          approval_type: "General",
          source: "batch",
          status: "pending",
        })
        .select("id")
        .single();

      if (glData) {
        const glLines = matchedLines.flatMap((line) => {
          const payDate = line.payment_date || line.created_at.slice(0, 10);
          const bookingNo = line.bookings?.booking_number || "";
          const txDesc = `${bookingNo} ${payDate} ${line.transaction_codes?.name || ""}`;
          const amount = Math.abs(Number(line.amount));
          return [
            {
              gl_id: glData.id,
              branch: "ENGO",
              account: line.transaction_codes?.debit_account || "",
              sub_account: line.transaction_codes?.debit_subaccount || "",
              debit_amount: amount,
              credit_amount: null,
              transaction_desc: txDesc,
              folio_line_id: line.id,
            },
            {
              gl_id: glData.id,
              branch: "ENGO",
              account: line.transaction_codes?.credit_account || "",
              sub_account: line.transaction_codes?.credit_subaccount || "",
              debit_amount: null,
              credit_amount: amount,
              transaction_desc: txDesc,
              folio_line_id: line.id,
            },
          ];
        });
        await supabase.from("gl_entry_lines").insert(glLines);
        erpProgress.next();

        // Push batch GL to Acumatica ERP
        const erpRes = await erpFetch("/api/erp/gl", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: latestDate,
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
        const unmatchedNote = newUnmatched.size > 0 ? ` (${newUnmatched.size} unmatched — please review)` : "";
        const nbr = erpData.batchNbr ? ` (${erpData.batchNbr})` : "";
        if (!erpData.success) {
          await rollbackFolioLines([...newMatched]);
          erpProgress.fail(`ERP sync failed: ${erpData.error}`);
        } else {
          // 傳票號碼存兩份 (同 folio-tab):
          //   folio_lines.erp_ref_nbr  — 每筆 line 對應的 ERP 單據號碼, 表格直接讀這欄.
          //                              批次 GL 涵蓋多筆 line, 所以這一批都寫同一個號碼.
          //   gl_entries.erp_batch_nbr — GL 分錄自己的號碼
          // 兩邊都要接 error: 之前 gl_entries 那邊沒接, 而那個欄位根本不存在, 靜默失敗了一路.
          if (erpData.batchNbr) {
            const [{ error: lineNbrError }, { error: glNbrError }] = await Promise.all([
              supabase.from("folio_lines").update({ erp_ref_nbr: erpData.batchNbr }).in("id", [...newMatched]),
              supabase.from("gl_entries").update({ erp_batch_nbr: erpData.batchNbr }).eq("id", glData.id),
            ]);
            // 寫不進去不影響 ERP (傳票已經建好了), 但畫面上看不到號碼, 所以要講出來
            const nbrError = lineNbrError ?? glNbrError;
            if (nbrError) toast.warning(`Posted to ERP (${erpData.batchNbr}) but could not save the voucher number: ${nbrError.message}`);
          }
          // 傳票有進 ERP 但還在 Hold — 不回滾 (回滾會讓人重試而產生第二張傳票), 只提示
          if (erpData.releaseError) {
            erpProgress.warn(`${newMatched.size} synced${nbr}${unmatchedNote} but the GL batch is still ON HOLD in Acumatica — ${erpData.releaseError}`);
          } else {
            erpProgress.success(`${newMatched.size} synced${nbr}${unmatchedNote}`);
          }
        }
      } else {
        await rollbackFolioLines([...newMatched]);
        erpProgress.fail(`GL creation failed${newUnmatched.size > 0 ? ` (${newUnmatched.size} unmatched too)` : ""}`);
      }
  }


  function typeLabel(line: RemittanceLine) {
    const txType = line.transaction_codes?.type;
    if (txType === "remittance-prepay") return "Remittance-prepay";
    if (txType === "remittance-final") return "Remittance-final";
    if (txType === "refund" || line.type === "refund") return "Refund";
    return "Payment";
  }

  return (
    <div className="space-y-4 mt-4">
      {erpProgress.dialog}
      {/* Filters + actions */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Start Date</Label>
            <DatePicker value={startDate} onChange={setStartDate} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">End Date</Label>
            <DatePicker value={endDate} onChange={setEndDate} defaultMonth={startDate} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Booking No.</Label>
            <Input className="w-36" value={bookingNo} onChange={(e) => setBookingNo(e.target.value)} placeholder="Search..." />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Transaction Code</Label>
            <Select value={txType} onValueChange={(v) => setTxType(v ?? "all")}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="remittance-prepay">Remittance-prepay</SelectItem>
                <SelectItem value="remittance-final">Remittance-final</SelectItem>
                <SelectItem value="refund">Refund</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Status</Label>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? "all")}>
              <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="on_hold">On hold</SelectItem>
                <SelectItem value="posted">Posted</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {txType !== "refund" && (
            <div className="ml-auto flex gap-2 items-end pb-0.5">
              <input ref={fileInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleUpload} />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="rounded-md border border-[#d1d5db] px-3 py-1.5 text-xs font-medium hover:bg-[#f3f4f6]"
              >
                ↑ Upload File{excelFileName ? ` (${excelFileName})` : ""}
              </button>
              <button
                onClick={handleCheck}
                disabled={checking || excelRows.length === 0}
                className="rounded-md bg-[#74a2b4] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#628d9e] disabled:opacity-50"
              >
                {checking ? "Checking..." : "Check"}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white shadow-sm overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-5" />
              <TableHead>Booking No.</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Transaction Code</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Payment Ref</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>傳票號碼</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Last Modified</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6">Loading...</TableCell></TableRow>
            ) : filtered.length === 0 ? (
              <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-6">No records</TableCell></TableRow>
            ) : filtered.map((line) => {
              const isUnmatched = unmatchedIds.has(line.id);
              const voided = isVoided(line);
              const amount = signedAmount(line);
              return (
                <TableRow key={line.id} className={isUnmatched ? "bg-red-50" : voided ? "opacity-60" : ""}>
                  <TableCell>
                    {isUnmatched && (
                      <span className="inline-block h-2 w-2 rounded-full bg-red-500" title="Unmatched — manual review required" />
                    )}
                  </TableCell>
                  <TableCell>
                    <a href={`/bookings/${line.booking_id}`} className="text-[#74a2b4] hover:underline text-sm font-medium">
                      {line.bookings?.booking_number || "-"}
                    </a>
                  </TableCell>
                  <TableCell className="text-sm">{line.payment_date || line.created_at.slice(0, 10)}</TableCell>
                  <TableCell className="text-sm">{typeLabel(line)}</TableCell>
                  {/* 帶號顯示: 退款是負數(標紅), 作廢行加刪除線表示不計入總額 */}
                  <TableCell
                    className={`text-right text-sm font-medium ${
                      voided ? "text-[#9ca3af] line-through" : amount < 0 ? "text-red-600" : ""
                    }`}
                    title={voided ? "作廢/沖銷，不計入總額" : undefined}
                  >
                    {amount.toLocaleString()}
                  </TableCell>
                  <TableCell className="text-sm font-mono">{line.reference_number || "-"}</TableCell>
                  <TableCell>
                    <Badge
                      className={`text-[10px] ${
                        line.status === "posted"
                          ? "bg-green-100 text-green-700 border-green-200"
                          : "bg-amber-100 text-amber-700 border-amber-200"
                      }`}
                    >
                      {line.status === "on_hold" ? "On hold" : line.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm font-mono">
                    {/* payment = GL BatchNbr, refund = AP ReferenceNbr, 兩者都存在 erp_ref_nbr */}
                    {line.erp_ref_nbr || "-"}
                  </TableCell>
                  <TableCell className="text-[11px] text-[#6b7280] whitespace-nowrap">
                    <div>{formatDateTime(line.created_at)}</div>
                    {nameOf(line.created_by) && <div className="text-[#9ca3af]">{nameOf(line.created_by)}</div>}
                  </TableCell>
                  <TableCell className="text-[11px] text-[#6b7280] whitespace-nowrap">
                    {line.updated_at && line.updated_at !== line.created_at ? (
                      <>
                        <div>{formatDateTime(line.updated_at)}</div>
                        {nameOf(line.updated_by) && <div className="text-[#9ca3af]">{nameOf(line.updated_by)}</div>}
                      </>
                    ) : (
                      <span className="text-[#9ca3af]">-</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          <tfoot>
            <tr className="border-t border-[#e5e7eb] bg-[#f9fafb]">
              <td colSpan={4} className="p-2 text-xs text-[#6b7280]">
                {filtered.length} records
                {voidedCount > 0 && (
                  <span className="ml-1 text-[#9ca3af]">（其中 {voidedCount} 筆作廢/沖銷，未計入總額）</span>
                )}
              </td>
              <td className="p-2 text-right text-sm font-semibold">{total.toLocaleString()}</td>
              <td colSpan={5} />
            </tr>
            {/* 總額口徑備註: 讓會計一眼看懂列的數字為什麼這樣加 */}
            <tr className="bg-[#f9fafb]">
              <td colSpan={10} className="px-2 pb-2 text-[11px] text-[#9ca3af]">
                總額口徑：
                {txType === "refund"
                  ? "「只看 Refund」檢視金額以絕對值顯示，總額為退款合計（正數）。"
                  : "退款以負數扣抵（與 Folio 一致）。"}
                作廢／沖銷的行仍會列出但不計入總額。
              </td>
            </tr>
          </tfoot>
        </Table>
      </div>
    </div>
  );
}
