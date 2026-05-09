"use client";

import { useEffect, useState } from "react";
import { CrudPage } from "@/components/crud-page";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createClient } from "@/lib/supabase/client";

interface TransactionCode {
  id: string;
  code: string;
  name: string;
}

interface ServiceItem {
  id: string;
  code: string;
  name: string;
  unit_type: string;
  transaction_code_id: string | null;
  color: string;
  category: string | null;
  subcategory: string | null;
  capacity_min: number | null;
  capacity_max: number | null;
  default_price: number | null;
  active: boolean;
}

const UNIT_TYPES = [
  { value: "day", label: "Day" },
  { value: "pax", label: "Pax (person)" },
  { value: "round", label: "Round" },
  { value: "room_night", label: "Room Night" },
];

const CATEGORIES = [
  { value: "Hotel", label: "Hotel" },
  { value: "Tour", label: "Tour" },
  { value: "Transfer", label: "Transfer" },
  { value: "Meal", label: "Meal" },
  { value: "Other", label: "Other" },
];

const SERVICE_COLORS = [
  { label: "Mist",    value: "#a8c4cc" },
  { label: "Sage",    value: "#a8c4a8" },
  { label: "Blush",   value: "#e8b4b8" },
  { label: "Butter",  value: "#e8d8a0" },
  { label: "Lavender",value: "#c4b8e0" },
  { label: "Peach",   value: "#f0c4a8" },
  { label: "Sky",     value: "#a8d0e8" },
  { label: "Mint",    value: "#a8d8c8" },
];

function ServiceItemForm({
  data,
  onChange,
}: {
  data: Partial<ServiceItem>;
  onChange: (field: string, value: any) => void;
}) {
  const [txCodes, setTxCodes] = useState<TransactionCode[]>([]);

  useEffect(() => {
    const supabase = createClient();
    supabase.from("transaction_codes").select("id, code, name").eq("active", true).order("code")
      .then(({ data }) => setTxCodes(data || []));
  }, []);

  return (
    <div className="space-y-4 py-2">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Category</Label>
          <Input
            value={data.category || ""}
            onChange={(e) => onChange("category", e.target.value)}
            placeholder="e.g. Hotel"
          />
          <div className="flex flex-wrap gap-1">
            {CATEGORIES.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => onChange("category", c.value)}
                className={`rounded px-2 py-0.5 text-xs transition-colors ${
                  data.category === c.value
                    ? "bg-[#74a2b4] text-white"
                    : "bg-muted text-muted-foreground hover:bg-[#74a2b4]/20"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <Label>Subcategory</Label>
          <Input
            value={data.subcategory || ""}
            onChange={(e) => onChange("subcategory", e.target.value)}
            placeholder="e.g. HSR, inland tour, AP-TOWN"
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Code</Label>
          <Input
            value={data.code || ""}
            onChange={(e) => onChange("code", e.target.value)}
            placeholder="e.g. HSR-DLX"
          />
        </div>
        <div className="space-y-2">
          <Label>Name</Label>
          <Input
            value={data.name || ""}
            onChange={(e) => onChange("name", e.target.value)}
            placeholder="e.g. Deluxe Room"
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Unit Type</Label>
          <Select
            value={data.unit_type || "day"}
            onValueChange={(v) => onChange("unit_type", v)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNIT_TYPES.map((u) => (
                <SelectItem key={u.value} value={u.value}>
                  {u.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>Transaction Code</Label>
          <Select
            value={txCodes.length > 0 ? (data.transaction_code_id || undefined) : undefined}
            onValueChange={(v) => onChange("transaction_code_id", v)}
          >
            <SelectTrigger>
              <span data-slot="select-value" className="flex flex-1 text-left text-sm">
                {data.transaction_code_id && txCodes.length > 0
                  ? (() => { const tc = txCodes.find((x) => x.id === data.transaction_code_id); return tc ? `${tc.code} - ${tc.name}` : null; })()
                  : <span className="text-muted-foreground">{txCodes.length > 0 ? "Select..." : "Loading..."}</span>}
              </span>
            </SelectTrigger>
            <SelectContent>
              {txCodes.map((tc) => (
                <SelectItem key={tc.id} value={tc.id}>
                  {tc.code} - {tc.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {data.category === "Hotel" && (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Capacity Min (pax)</Label>
            <Input
              type="number"
              value={data.capacity_min ?? ""}
              onChange={(e) => onChange("capacity_min", e.target.value ? parseInt(e.target.value) : null)}
              placeholder="e.g. 1"
            />
          </div>
          <div className="space-y-2">
            <Label>Capacity Max (pax)</Label>
            <Input
              type="number"
              value={data.capacity_max ?? ""}
              onChange={(e) => onChange("capacity_max", e.target.value ? parseInt(e.target.value) : null)}
              placeholder="e.g. 4"
            />
          </div>
        </div>
      )}
      {/* TODO: uncomment after running: ALTER TABLE service_items ADD COLUMN default_price numeric DEFAULT 0; */}
      {/* <div className="space-y-2">
        <Label>Default Price <span className="text-xs text-muted-foreground">(auto-fill when added to order)</span></Label>
        <Input
          type="number"
          min={0}
          value={data.default_price ?? ""}
          placeholder="0"
          onChange={(e) => onChange("default_price", e.target.value ? parseFloat(e.target.value) : null)}
        />
      </div> */}
      <div className="space-y-2">
        <Label>Display Color</Label>
        <div className="flex flex-wrap gap-2">
          {SERVICE_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              className={`h-8 w-8 rounded-full border-2 ${
                data.color === c.value
                  ? "border-foreground"
                  : "border-transparent"
              }`}
              style={{ backgroundColor: c.value }}
              onClick={() => onChange("color", c.value)}
              title={c.label}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function ServiceItemsPage() {
  return (
    <CrudPage<ServiceItem>
      title="Service Items"
      table="service_items"
      select="*"
      columns={[
        {
          key: "category",
          label: "Category",
          render: (r) => (
            <span>
              {r.category || "-"}
              {r.subcategory && <span className="ml-1 text-[#9ca3af]">/ {r.subcategory}</span>}
            </span>
          ),
        },
        { key: "code", label: "Code" },
        { key: "name", label: "Name" },
        {
          key: "unit_type",
          label: "Unit",
          render: (r) =>
            UNIT_TYPES.find((u) => u.value === r.unit_type)?.label || r.unit_type,
        },
        {
          key: "capacity_min",
          label: "Capacity",
          render: (r) =>
            r.capacity_min || r.capacity_max
              ? `${r.capacity_min ?? "?"}-${r.capacity_max ?? "?"} pax`
              : "-",
        },
        {
          key: "color",
          label: "Color",
          render: (r) => (
            <span
              className="inline-block h-4 w-4 rounded-full border"
              style={{ backgroundColor: r.color }}
            />
          ),
        },
      ]}
      defaultValues={{ unit_type: "day", color: "#6B7280", category: "Other", active: true }}
      orderBy={[
        { column: "category", ascending: true },
        { column: "subcategory", ascending: true },
        { column: "code", ascending: true },
      ]}
      searchFields={["code", "name", "category", "subcategory"]}
      searchPlaceholder="Search code / name / category..."
      renderForm={(data, onChange) => (
        <ServiceItemForm data={data} onChange={onChange} />
      )}
    />
  );
}
