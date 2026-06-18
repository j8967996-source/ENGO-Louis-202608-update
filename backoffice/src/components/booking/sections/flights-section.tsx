"use client";

import { useEffect, useState, useCallback } from "react";
import { Trash2, Pencil, Plane } from "lucide-react";
import { DatePicker } from "@/components/ui/date-picker";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

interface Flight {
  id: string;
  flight_date: string;
  flight_time: string | null;
  departure_airport: string;
  arrival_airport: string;
  type: string;
  notes: string | null;
}

interface FlightForm {
  date: string;
  time: string;
  from: string;
  to: string;
  notes: string;
}

interface FlightsSectionProps {
  bookingId: string;
  startDate?: string;
  endDate?: string;
  groupStartDate?: string;
  groupEndDate?: string;
}

const AIRPORTS = ["ENL", "CRK", "CEB", "PPS", "USU"];

const emptyForm = (): FlightForm => ({ date: "", time: "", from: "", to: "", notes: "" });

function FlightFormFields({ form, setForm, label }: { form: FlightForm; setForm: (f: FlightForm) => void; label: string }) {
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-xs">Date</Label>
          <DatePicker value={form.date} onChange={(v) => setForm({ ...form, date: v })} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Time (HH:MM)</Label>
          <Input placeholder="e.g. 08:40" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-xs">From *</Label>
          <Select value={form.from} onValueChange={(v) => v && setForm({ ...form, from: v })}>
            <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent>
              {AIRPORTS.map((code) => <SelectItem key={code} value={code}>{code}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">To *</Label>
          <Select value={form.to} onValueChange={(v) => v && setForm({ ...form, to: v })}>
            <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent>
              {AIRPORTS.map((code) => <SelectItem key={code} value={code}>{code}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Notes</Label>
        <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </div>
    </div>
  );
}

export function FlightsSection({ bookingId, startDate, endDate, groupStartDate, groupEndDate }: FlightsSectionProps) {
  const supabase = createClient();
  const [flights, setFlights] = useState<Flight[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingFlight, setEditingFlight] = useState<Flight | null>(null); // for single edit
  const [deleteTarget, setDeleteTarget] = useState<Flight | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pickup, setPickup] = useState<FlightForm>(emptyForm());
  const [dropoff, setDropoff] = useState<FlightForm>(emptyForm());
  const [saving, setSaving] = useState(false);

  const rangeStart = groupStartDate || startDate;
  const rangeEnd = groupEndDate || endDate;

  const fetchFlights = useCallback(async () => {
    const { data } = await supabase.from("flights").select("*").eq("booking_id", bookingId).order("flight_date");
    setFlights((data as Flight[]) || []);
  }, [bookingId]);

  useEffect(() => { fetchFlights(); }, [fetchFlights]);

  function openNew() {
    setEditingFlight(null);
    setPickup({ date: rangeStart || "", time: "", from: "CRK", to: "ENL", notes: "" });
    setDropoff({ date: rangeEnd || "", time: "", from: "ENL", to: "CRK", notes: "" });
    setDialogOpen(true);
  }

  function openEdit(f: Flight) {
    setEditingFlight(f);
    const form: FlightForm = {
      date: f.flight_date,
      time: f.flight_time ? f.flight_time.slice(0, 5) : "",
      from: f.departure_airport,
      to: f.arrival_airport,
      notes: f.notes || "",
    };
    if (f.type === "pickup") {
      setPickup(form);
      setDropoff(emptyForm());
    } else {
      setDropoff(form);
      setPickup(emptyForm());
    }
    setDialogOpen(true);
  }

  function isOutsideRange(flightDate: string): boolean {
    if (!rangeStart || !rangeEnd) return false;
    return flightDate < rangeStart || flightDate > rangeEnd;
  }

  function formToPayload(form: FlightForm, type: string) {
    return {
      booking_id: bookingId,
      type,
      flight_date: form.date,
      flight_time: form.time || null,
      departure_airport: form.from,
      arrival_airport: form.to,
      notes: form.notes || null,
    };
  }

  async function handleSave() {
    const hasPickup = pickup.date && pickup.from && pickup.to;
    const hasDropoff = dropoff.date && dropoff.from && dropoff.to;

    if (!hasPickup && !hasDropoff) {
      toast.error("Fill in at least one flight"); return;
    }

    setSaving(true);

    if (editingFlight) {
      // Single edit mode
      const form = editingFlight.type === "pickup" ? pickup : dropoff;
      if (!form.date || !form.from || !form.to) {
        toast.error("Please fill required fields"); setSaving(false); return;
      }
      const { error } = await supabase.from("flights")
        .update(formToPayload(form, editingFlight.type))
        .eq("id", editingFlight.id);
      if (error) { toast.error(error.message); setSaving(false); return; }
    } else {
      // New mode — insert whichever has data
      const inserts = [];
      if (hasPickup) inserts.push(formToPayload(pickup, "pickup"));
      if (hasDropoff) inserts.push(formToPayload(dropoff, "dropoff"));
      const { error } = await supabase.from("flights").insert(inserts);
      if (error) { toast.error(error.message); setSaving(false); return; }
    }

    toast.success("Saved");
    setDialogOpen(false);
    fetchFlights();
    setSaving(false);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    await supabase.from("flights").delete().eq("id", deleteTarget.id);
    setDeleteTarget(null);
    setDeleting(false);
    fetchFlights();
  }

  const isEditMode = !!editingFlight;

  return (
    <div className="rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
      <div className="flex items-center justify-between border-b border-[#e5e7eb] px-5 py-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-[#111827]"><Plane className="h-4 w-4 text-[#74a2b4]" />Flights</h3>
        <button onClick={openNew} className="rounded-md bg-[#74a2b4] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#628d9e]">
          + Add Flight
        </button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[100px]">Type</TableHead>
            <TableHead className="w-[130px]">Date</TableHead>
            <TableHead className="w-[80px]">Time</TableHead>
            <TableHead className="w-[80px]">From</TableHead>
            <TableHead className="w-[80px]">To</TableHead>
            <TableHead>Notes</TableHead>
            <TableHead className="w-[72px]" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {flights.length === 0 ? (
            <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No flights</TableCell></TableRow>
          ) : flights.map((f) => {
            const outside = isOutsideRange(f.flight_date);
            return (
              <TableRow key={f.id} className={outside ? "bg-amber-50" : ""}>
                <TableCell>
                  <Badge variant="secondary" className={f.type === "pickup"
                    ? "bg-sky-600 text-white border-transparent hover:bg-sky-600"
                    : "bg-sky-100 text-sky-700 border-transparent hover:bg-sky-100"}>
                    {f.type === "pickup" ? "Pickup" : "Dropoff"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <span className={outside ? "font-bold text-amber-600" : ""}>{f.flight_date}</span>
                  {outside && (
                    <span className="ml-1.5 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                      ⚠ Outside group dates
                    </span>
                  )}
                </TableCell>
                <TableCell>{f.flight_time ? f.flight_time.slice(0, 5) : "-"}</TableCell>
                <TableCell>{f.departure_airport}</TableCell>
                <TableCell>{f.arrival_airport}</TableCell>
                <TableCell className="text-sm text-[#6b7280]">{f.notes || "-"}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(f)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="sm" className="text-red-400 hover:text-red-600 hover:bg-red-50" onClick={() => setDeleteTarget(f)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:!max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {isEditMode
                ? `Edit ${editingFlight?.type === "pickup" ? "Pickup" : "Dropoff"}`
                : "Add Flights"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            {(!isEditMode || editingFlight?.type === "pickup") && (
              <FlightFormFields form={pickup} setForm={setPickup} label="✈ Pickup (Arrival)" />
            )}
            {(!isEditMode || editingFlight?.type === "dropoff") && (
              <FlightFormFields form={dropoff} setForm={setDropoff} label="✈ Dropoff (Departure)" />
            )}
          </div>
          <DialogFooter>
            <button onClick={() => setDialogOpen(false)} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">Cancel</button>
            <button onClick={handleSave} disabled={saving} className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e] disabled:opacity-50">
              {saving ? "Saving..." : "Save"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 刪除航班確認 (跟 Guests 同款系統小視窗) */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Delete Flight</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {deleteTarget ? `${deleteTarget.type === "pickup" ? "Pickup" : "Dropoff"} ${deleteTarget.flight_date}` : ""} — This action cannot be undone.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" disabled={deleting} onClick={handleDelete}>{deleting ? "Deleting…" : "Delete"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
