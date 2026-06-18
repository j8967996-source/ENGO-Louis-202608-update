"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import type { BookingData } from "@/app/(app)/bookings/[id]/page";

interface AllocLineRow {
  bill_id: string;
  bill_no: string;
  cost_type: string;
  alloc_amount: number;
  status: string;
  type: string;
  desc: string;
  rule: string;
}

export function CostTab({ booking }: { booking: BookingData }) {
  const supabase = createClient();
  const [rows, setRows] = useState<AllocLineRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    // Bills allocated to this booking, with lines
    const { data: allocs, error } = await supabase
      .from("bill_allocations")
      .select("bill_id, bills(id, bill_no, type, status, allocation_rule, bill_lines(amount, transaction_desc, cost_types(cost_type)))")
      .eq("booking_id", booking.id);
    if (error) { toast.error(error.message); setLoading(false); return; }

    const billIds = (allocs || []).map((r: any) => r.bill_id);
    if (billIds.length === 0) { setRows([]); setLoading(false); return; }

    // Get all bookings allocated to these bills (for pax/booking split)
    const { data: allAllocs } = await supabase
      .from("bill_allocations")
      .select("bill_id, booking_id")
      .in("bill_id", billIds);

    // Get pax for each booking referenced
    const allBookingIds = Array.from(new Set((allAllocs || []).map((a: any) => a.booking_id)));
    const { data: guests } = await supabase
      .from("guests")
      .select("booking_id")
      .eq("is_cancelled", false)
      .in("booking_id", allBookingIds);
    const paxByBooking: Record<string, number> = {};
    (guests || []).forEach((g: any) => {
      paxByBooking[g.booking_id] = (paxByBooking[g.booking_id] || 0) + 1;
    });

    // Map: bill_id -> list of allocation booking ids
    const allocsByBill: Record<string, string[]> = {};
    (allAllocs || []).forEach((a: any) => {
      if (!allocsByBill[a.bill_id]) allocsByBill[a.bill_id] = [];
      allocsByBill[a.bill_id].push(a.booking_id);
    });

    const out: AllocLineRow[] = [];
    (allocs || []).forEach((r: any) => {
      const bill = r.bills;
      if (!bill || bill.status !== "completed") return;
      const billAllocBookings = allocsByBill[r.bill_id] || [];
      const totalCount = billAllocBookings.length || 1;
      const totalPax = billAllocBookings.reduce((s, bid) => s + (paxByBooking[bid] || 0), 0);
      const myPax = paxByBooking[booking.id] || 0;
      const rule = bill.allocation_rule || "booking";

      (bill.bill_lines || []).forEach((l: any) => {
        const lineAmt = Number(l.amount || 0);
        let allocated: number;
        if (rule === "pax" && totalPax > 0) {
          allocated = lineAmt * (myPax / totalPax);
        } else {
          allocated = lineAmt / totalCount;
        }
        out.push({
          bill_id: bill.id,
          bill_no: bill.bill_no,
          cost_type: l.cost_types?.cost_type || "-",
          alloc_amount: Math.round(allocated * 100) / 100,
          status: bill.status,
          type: bill.type,
          desc: l.transaction_desc || "",
          rule,
        });
      });
    });

    out.sort((a, b) => b.alloc_amount - a.alloc_amount);
    setRows(out);
    setLoading(false);
  }, [booking.id]);

  useEffect(() => { load(); }, [load]);

  const totalPHP = rows.reduce((s, r) => s + r.alloc_amount, 0);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#e5e7eb] bg-white shadow-sm overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cost Type</TableHead>
              <TableHead>Allocation Reference</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Rule</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Amount (PHP)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-6">Loading...</TableCell></TableRow>
            ) : rows.length === 0 ? (
              <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-6">No cost allocated</TableCell></TableRow>
            ) : rows.map((r, i) => (
              <TableRow key={`${r.bill_id}-${i}`}>
                <TableCell className="text-sm">{r.cost_type}</TableCell>
                <TableCell>
                  <a href={`/bills/${r.bill_id}`} className="text-[#74a2b4] hover:underline text-sm font-medium">
                    {r.bill_no}
                  </a>
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className={r.type === "Reimbursement" ? "border-[#d8c9e0] bg-[#f7f3fa] text-[#7d5a96] text-[10px]" : "border-blue-300 text-blue-700 text-[10px]"}>
                    {r.type}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs text-[#6b7280]">{r.rule === "pax" ? "By Pax" : "By Booking"}</TableCell>
                <TableCell>
                  <Badge variant="secondary" className={
                    r.status === "completed" ? "bg-green-100 text-green-700 border-transparent text-[10px]" :
                    "bg-gray-100 text-gray-600 border-transparent text-[10px]"
                  }>
                    {r.status.charAt(0).toUpperCase() + r.status.slice(1)}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs text-[#6b7280] max-w-[200px] truncate">{r.desc || "-"}</TableCell>
                <TableCell className="text-right text-sm font-medium">{r.alloc_amount.toLocaleString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <tfoot>
            <tr className="border-t border-[#e5e7eb] bg-[#f9fafb]">
              <td colSpan={6} className="p-2 text-xs text-[#6b7280]">{rows.length} line(s)</td>
              <td className="p-2 text-right text-sm font-semibold">{totalPHP.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
            </tr>
          </tfoot>
        </Table>
      </div>
    </div>
  );
}
