"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

const PAGE_SIZE = 50;

interface Bill {
  id: string;
  bill_no: string;
  type: string;
  date: string;
  amount: number;
  description: string | null;
  status: string;
  acu_ref_nbr: string | null;
  vendors: { vendor: string; vendor_name: string } | null;
  bill_lines: { cost_types: { cost_type: string } | null }[];
  bill_allocations: { booking_id: string; bookings: { booking_number: string } }[];
}

export default function BillsListPage() {
  const supabase = createClient();
  const [bills, setBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => { fetchBills(); }, []);
  // 任何 filter 改了就跳回第一頁, 不然會卡在空頁
  useEffect(() => { setPage(0); }, [search, typeFilter, statusFilter, startDate, endDate]);

  async function fetchBills() {
    setLoading(true);
    const { data, error } = await supabase
      .from("bills")
      .select("id, bill_no, type, date, amount, description, status, acu_ref_nbr, vendors(vendor, vendor_name), bill_lines(cost_types(cost_type)), bill_allocations(booking_id, bookings(booking_number))")
      .order("date", { ascending: false })
      .order("bill_no", { ascending: false });
    if (error) toast.error(error.message);
    else setBills((data as unknown as Bill[]) || []);
    setLoading(false);
  }

  const filtered = bills.filter((b) => {
    if (typeFilter !== "all" && b.type !== typeFilter) return false;
    if (statusFilter !== "all" && b.status !== statusFilter) return false;
    if (startDate && b.date < startDate) return false;
    if (endDate && b.date > endDate) return false;

    if (search) {
      const q = search.toLowerCase();
      const bookings = b.bill_allocations?.map((a) => a.bookings?.booking_number).join(" ") || "";
      const costTypes = b.bill_lines?.map((l) => l.cost_types?.cost_type).filter(Boolean).join(" ") || "";
      const haystack = [
        b.bill_no, b.description, b.vendors?.vendor, b.vendors?.vendor_name,
        costTypes, b.acu_ref_nbr, bookings,
      ].join(" ").toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedBills = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-[#111827]">Bills</h1>
        <a
          href="/bills/new"
          suppressHydrationWarning
          className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
        >
          + New Bill
        </a>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Start Date</Label>
          <DatePicker value={startDate} onChange={setStartDate} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">End Date</Label>
          <DatePicker value={endDate} onChange={setEndDate} defaultMonth={startDate} />
        </div>
        <Input
          className="w-64"
          placeholder="Search bill #, vendor, cost type, booking..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v ?? "all")}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            <SelectItem value="Bill">Bill</SelectItem>
            <SelectItem value="Reimbursement">Reimbursement</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? "all")}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="draft">Draft</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bill No.</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Description</TableHead>
              <TableHead>ERP Ref</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Amount (PHP)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-6">Loading...</TableCell></TableRow>
            ) : filtered.length === 0 ? (
              <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-6">No bills</TableCell></TableRow>
            ) : pagedBills.map((b) => (
              <TableRow key={b.id} className="cursor-pointer hover:bg-[#f9fafb]">
                <TableCell>
                  <a href={`/bills/${b.id}`} className="font-medium text-[#74a2b4] hover:underline">
                    {b.bill_no}
                  </a>
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className={b.type === "Reimbursement" ? "border-[#d8c9e0] bg-[#f7f3fa] text-[#7d5a96]" : "border-blue-300 text-blue-700"}>
                    {b.type}
                  </Badge>
                </TableCell>
                <TableCell className="text-sm">{b.date}</TableCell>
                <TableCell className="text-sm">{b.vendors ? `${b.vendors.vendor}` : "-"}</TableCell>
                <TableCell className="text-xs text-[#6b7280] max-w-[260px] truncate">{b.description || "-"}</TableCell>
                <TableCell className="text-xs text-[#6b7280]">{b.acu_ref_nbr || "-"}</TableCell>
                <TableCell>
                  <Badge variant="secondary" className={
                    b.status === "completed" ? "bg-green-100 text-green-700 border-transparent" :
                    "bg-gray-100 text-gray-600 border-transparent"
                  }>
                    {b.status.charAt(0).toUpperCase() + b.status.slice(1)}
                  </Badge>
                </TableCell>
                <TableCell className="text-right font-medium">{Number(b.amount).toLocaleString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {!loading && filtered.length > PAGE_SIZE && (
        <div className="flex items-center justify-between text-sm text-[#6b7280]">
          <span>
            {page * PAGE_SIZE + 1}-{Math.min((page + 1) * PAGE_SIZE, filtered.length)} / {filtered.length}
            {search.trim() ? ` (符合 "${search}")` : ""}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="rounded-md border border-[#e5e7eb] px-3 py-1 text-sm hover:bg-[#f3f4f6] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ← Prev
            </button>
            <span className="px-2 text-xs text-[#9ca3af]">
              {page + 1} / {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page >= totalPages - 1}
              className="rounded-md border border-[#e5e7eb] px-3 py-1 text-sm hover:bg-[#f3f4f6] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
