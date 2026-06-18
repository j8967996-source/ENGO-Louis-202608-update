"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { useRole } from "@/components/role-provider";
import { can } from "@/lib/permissions";

interface Group {
  id: string;
  group_number: string;
  start_date: string;
  end_date: string;
  notes: string | null;
  tour_types: { code: string; name: string } | null;
  group_guides: { role: string; guides: { name: string; calendar_color: string } }[];
  // 不算 cancelled 的有效 booking 數 (空團檢查用)
  activeBookingCount: number;
}

export default function GroupsListPage() {
  const supabase = createClient();
  const role = useRole();
  const [groups, setGroups] = useState<Group[]>([]);
  const [paxByGroup, setPaxByGroup] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      setLoading(true);
      // 一次撈 groups + 它們底下的 bookings (只要 id + status 算數量用)
      const { data, error } = await supabase
        .from("groups")
        .select("id, group_number, start_date, end_date, notes, tour_types(code, name), group_guides(role, guides(name, calendar_color)), bookings(id, status)")
        .order("start_date", { ascending: true });
      if (error) {
        toast.error(error.message);
      } else {
        const enriched = ((data as any[]) || []).map((g) => ({
          ...g,
          activeBookingCount: (g.bookings || []).filter((b: any) => b.status !== "cancelled").length,
        }));
        setGroups(enriched as Group[]);

        const { data: guests } = await supabase
          .from("guests")
          .select("bookings!inner(group_id)")
          .eq("is_cancelled", false);
        const counts: Record<string, number> = {};
        (guests || []).forEach((g: any) => {
          const gid = g.bookings?.group_id;
          if (gid) counts[gid] = (counts[gid] || 0) + 1;
        });
        setPaxByGroup(counts);
      }
      setLoading(false);
    })();
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-[#111827]">Groups</h1>
        {can(role, "group.create") && (
          <a href="/groups/new" className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]">
            + New Group
          </a>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Group #</TableHead>
              <TableHead>Period</TableHead>
              <TableHead>Tour Type</TableHead>
              <TableHead>Pax</TableHead>
              <TableHead>Guide</TableHead>
              <TableHead>Notes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              [...Array(5)].map((_, i) => (
                <TableRow key={`skel-${i}`}>
                  {[...Array(5)].map((__, j) => (
                    <TableCell key={j}><Skeleton className="h-4 w-full max-w-[120px]" /></TableCell>
                  ))}
                </TableRow>
              ))
            ) : groups.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No groups</TableCell></TableRow>
            ) : groups.map((g) => (
              <TableRow key={g.id} className="cursor-pointer hover:bg-[#f9fafb]">
                <TableCell>
                  <div className="flex items-center gap-1.5">
                    <a href={`/groups/${g.id}`} className="font-medium text-[#74a2b4] hover:underline">{g.group_number}</a>
                    {g.activeBookingCount === 0 && (
                      <Badge variant="secondary" className="bg-amber-100 text-amber-700 hover:bg-amber-200 border-transparent text-[10px] px-1.5 py-0" title="此團底下沒有任何有效訂單">
                        Empty
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-sm">{g.start_date} ~ {g.end_date}</TableCell>
                <TableCell>{g.tour_types ? `${g.tour_types.code} - ${g.tour_types.name}` : "-"}</TableCell>
                <TableCell className="text-sm">{paxByGroup[g.id] ?? 0}</TableCell>
                <TableCell>
                  {g.group_guides?.filter((gg) => gg.role === "guide").map((gg) => (
                    <span key={gg.guides?.name} className="mr-2 inline-flex items-center gap-1 text-sm">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: gg.guides?.calendar_color }} />
                      {gg.guides?.name}
                    </span>
                  ))}
                </TableCell>
                <TableCell className="max-w-[200px] truncate text-sm text-[#6b7280]">{g.notes || "-"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
