"use client";

import { useEffect, useState, useCallback } from "react";
import { Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { naturalSortByCode } from "@/lib/natural-sort";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

interface TourType {
  id: string;
  code: string;
  name: string;
}
interface ServiceItem {
  id: string;
  code: string;
  name: string;
  unit_type: string;
}
interface TemplateRow {
  id: string;
  tour_type_id: string;
  service_item_id: string;
  day_number: number | null;
  quantity_ratio: number;
  sort_order: number;
  service_items: ServiceItem | null;
}

export default function TemplatesPage() {
  const supabase = createClient();
  const [tourTypes, setTourTypes] = useState<TourType[]>([]);
  const [serviceItems, setServiceItems] = useState<ServiceItem[]>([]);
  const [selectedTourType, setSelectedTourType] = useState<string>("");
  const [rows, setRows] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState(false);

  // New row form
  const [newRow, setNewRow] = useState({
    service_item_id: "",
    day_number: "",
    quantity_ratio: "1",
    sort_order: "0",
  });

  useEffect(() => {
    const supabase = createClient();
    Promise.all([
      supabase.from("tour_types").select("id, code, name").eq("active", true).order("code"),
      supabase.from("service_items").select("id, code, name, unit_type").eq("active", true).order("code"),
    ]).then(([ttRes, siRes]) => {
      setTourTypes(naturalSortByCode(ttRes.data || []));
      setServiceItems(naturalSortByCode(siRes.data || []));
    });
  }, []);

  const fetchTemplates = useCallback(
    async (tourTypeId: string) => {
      if (!tourTypeId) return;
      setLoading(true);
      const { data, error } = await supabase
        .from("tour_type_templates")
        .select("*, service_items(id, code, name, unit_type)")
        .eq("tour_type_id", tourTypeId)
        .order("sort_order")
        .order("day_number");
      if (error) toast.error(error.message);
      else setRows((data as TemplateRow[]) || []);
      setLoading(false);
    },
    []
  );

  useEffect(() => {
    if (selectedTourType) fetchTemplates(selectedTourType);
    else setRows([]);
  }, [selectedTourType, fetchTemplates]);

  async function addRow() {
    if (!selectedTourType || !newRow.service_item_id) {
      toast.error("Select a service item");
      return;
    }
    const { error } = await supabase.from("tour_type_templates").insert({
      tour_type_id: selectedTourType,
      service_item_id: newRow.service_item_id,
      day_number: newRow.day_number ? parseInt(newRow.day_number) : null,
      quantity_ratio: parseFloat(newRow.quantity_ratio) || 1,
      sort_order: parseInt(newRow.sort_order) || 0,
    });
    if (error) toast.error(error.message);
    else {
      toast.success("Added");
      setNewRow({ service_item_id: "", day_number: "", quantity_ratio: "1", sort_order: "0" });
      fetchTemplates(selectedTourType);
    }
  }

  async function deleteRow(id: string) {
    const { error } = await supabase
      .from("tour_type_templates")
      .delete()
      .eq("id", id);
    if (error) toast.error(error.message);
    else fetchTemplates(selectedTourType);
  }

  const selectedName =
    tourTypes.find((t) => t.id === selectedTourType)?.name || "";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Tour Type Templates</h1>
      </div>

      <div className="space-y-2">
        <Label>Select Tour Type</Label>
        <Select value={selectedTourType || undefined} onValueChange={(v) => setSelectedTourType(v ?? "")}>
          <SelectTrigger className="w-[300px]">
            <span data-slot="select-value" className="flex flex-1 text-left text-sm">
              {selectedTourType && tourTypes.length > 0
                ? (() => { const t = tourTypes.find((x) => x.id === selectedTourType); return t ? `${t.code} - ${t.name}` : null; })()
                : <span className="text-muted-foreground">{tourTypes.length > 0 ? "Choose a tour type..." : "Loading..."}</span>}
            </span>
          </SelectTrigger>
          <SelectContent>
            {tourTypes.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.code} - {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {selectedTourType && (
        <Card>
          <CardHeader>
            <CardTitle>Template: {selectedName}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Service Item</TableHead>
                    <TableHead>Day #</TableHead>
                    <TableHead>Qty Ratio</TableHead>
                    <TableHead>Sort</TableHead>
                    <TableHead className="w-[60px]" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground">
                        Loading...
                      </TableCell>
                    </TableRow>
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground">
                        No template items. Add one below.
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>
                          {r.service_items?.code} - {r.service_items?.name}
                          <span className="ml-2 text-xs text-muted-foreground">
                            ({r.service_items?.unit_type})
                          </span>
                        </TableCell>
                        <TableCell>{r.day_number ?? "-"}</TableCell>
                        <TableCell>{r.quantity_ratio}</TableCell>
                        <TableCell>{r.sort_order}</TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-400 hover:text-red-600 hover:bg-red-50"
                            onClick={() => deleteRow(r.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Add row */}
            <div className="flex items-end gap-3">
              <div className="flex-1 space-y-1">
                <Label className="text-xs">Service Item</Label>
                <Select
                  value={newRow.service_item_id || undefined}
                  onValueChange={(v) =>
                    setNewRow((p) => ({ ...p, service_item_id: v ?? "" }))
                  }
                >
                  <SelectTrigger>
                    <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                      {newRow.service_item_id && serviceItems.length > 0
                        ? (() => { const s = serviceItems.find((x) => x.id === newRow.service_item_id); return s ? `${s.code} - ${s.name}` : null; })()
                        : <span className="text-muted-foreground">{serviceItems.length > 0 ? "Select..." : "Loading..."}</span>}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {serviceItems.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.code} - {s.name} ({s.unit_type})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-20 space-y-1">
                <Label className="text-xs">Day #</Label>
                <Input
                  type="number"
                  min={1}
                  value={newRow.day_number}
                  onChange={(e) =>
                    setNewRow((p) => ({ ...p, day_number: e.target.value }))
                  }
                  placeholder="-"
                />
              </div>
              <div className="w-20 space-y-1">
                <Label className="text-xs">Ratio</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={newRow.quantity_ratio}
                  onChange={(e) =>
                    setNewRow((p) => ({ ...p, quantity_ratio: e.target.value }))
                  }
                />
              </div>
              <div className="w-20 space-y-1">
                <Label className="text-xs">Sort</Label>
                <Input
                  type="number"
                  value={newRow.sort_order}
                  onChange={(e) =>
                    setNewRow((p) => ({ ...p, sort_order: e.target.value }))
                  }
                />
              </div>
              <Button onClick={addRow}>Add</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
