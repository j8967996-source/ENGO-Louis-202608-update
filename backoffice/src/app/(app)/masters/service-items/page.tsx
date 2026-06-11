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
import { Calculator } from "lucide-react";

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
  // 成本 (給 quote 快速報價算毛利, 跟下面 quote_default_price 解耦)
  cost_price: number | null;
  cost_currency: "PHP" | "TWD" | null;
  // 報價試算 (sales-tools/quote 客製模式) 用的欄位
  quote_visible: boolean;
  quote_default_price: number | null;
  quote_currency: "PHP" | "TWD" | null;
  quote_type: "qty" | "check" | null;
  quote_note: string | null;
  quote_contract_discount: number | null;
  quote_category: string | null;
  quote_display_order: number | null;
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
  const [quoteCategories, setQuoteCategories] = useState<string[]>([]);

  useEffect(() => {
    const supabase = createClient();
    supabase.from("transaction_codes").select("id, code, name").eq("active", true).order("code")
      .then(({ data }) => setTxCodes(data || []));
    // 撈現有 quote_category 給 datalist 自動完成 (dedupe)
    supabase.from("service_items").select("quote_category").not("quote_category", "is", null)
      .then(({ data }) => {
        const set = new Set<string>();
        for (const r of data ?? []) {
          const c = (r as { quote_category: string | null }).quote_category;
          if (c) set.add(c);
        }
        setQuoteCategories([...set].sort());
      });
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
      {/* === 成本 + 報價試算設定 (整合) === */}
      {(() => {
        const unit = data.unit_type;
        const costBasisLabel =
          unit === "pax" ? "1 人份" :
          unit === "day" ? "1 天 (整體 / 不分人)" :
          unit === "round" ? "1 趟 (整體 / 不分人)" :
          unit === "room_night" ? "1 間 × 1 晚 (整體, 不分人)" :
          "1 單位";
        const showSplitNote = unit && unit !== "pax";
        return (
          <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-3">
            <div className="text-sm font-semibold text-amber-900">成本 / 報價</div>

            {/* 成本價 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Cost Price（{costBasisLabel}）</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={data.cost_price ?? ""}
                  placeholder="0"
                  onChange={(e) =>
                    onChange("cost_price", e.target.value ? parseFloat(e.target.value) : null)
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Cost Currency</Label>
                <Select
                  value={data.cost_currency ?? ""}
                  onValueChange={(v) => onChange("cost_currency", v || null)}
                >
                  <SelectTrigger><SelectValue placeholder="選..." /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PHP">PHP</SelectItem>
                    <SelectItem value="TWD">TWD</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {showSplitNote && (
              <div className="text-[10px] text-muted-foreground">
                計算時會按人數自動攤分 (例如 1 天 1000 / 4 人 = 250 / 人).
              </div>
            )}

            {/* 售價 (加購到訂單時帶入的對客售價) */}
            <div className="grid grid-cols-2 gap-3 border-t border-amber-200 pt-3">
              <div className="space-y-1">
                <Label className="text-xs">Sell Price 售價</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={data.default_price ?? ""}
                  placeholder="0"
                  onChange={(e) => onChange("default_price", e.target.value ? parseFloat(e.target.value) : null)}
                />
                <div className="text-[10px] text-muted-foreground">加購到訂單時自動帶入此對客售價</div>
              </div>
            </div>

            {/* 在報價試算顯示 */}
            <div className="border-t border-amber-200 pt-3">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="quote_visible"
                  checked={!!data.quote_visible}
                  onChange={(e) => onChange("quote_visible", e.target.checked)}
                  className="h-4 w-4"
                />
                <label htmlFor="quote_visible" className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                  <Calculator className="h-3.5 w-3.5" />
                  Quote
                </label>
              </div>

              {data.quote_visible && (
                <div className="mt-3 space-y-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Quote Category（顯示用分類）</Label>
                    <Input
                      value={data.quote_category ?? ""}
                      placeholder="點下拉選或自己打新分類"
                      onChange={(e) => onChange("quote_category", e.target.value || null)}
                      list="quote-category-list"
                    />
                    <datalist id="quote-category-list">
                      {quoteCategories.map(c => <option key={c} value={c} />)}
                    </datalist>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">勾選方式</Label>
                      <Select
                        value={data.quote_type ?? ""}
                        onValueChange={(v) => onChange("quote_type", v || null)}
                      >
                        <SelectTrigger><SelectValue placeholder="選..." /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="qty">可填數量 (例：餐食幾次)</SelectItem>
                          <SelectItem value="check">只能勾選 (0 或 1)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">計價單位（顯示用）</Label>
                      <Input
                        value={data.quote_note ?? ""}
                        placeholder="例：晚 / 次 / 趟"
                        onChange={(e) => onChange("quote_note", e.target.value || null)}
                      />
                      <div className="text-[9px] text-muted-foreground">
                        客製模式單價旁顯示，如「800/次」
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">排序</Label>
                      <Input
                        type="number"
                        min={0}
                        value={data.quote_display_order ?? ""}
                        placeholder="0"
                        onChange={(e) =>
                          onChange("quote_display_order", e.target.value ? parseInt(e.target.value) : null)
                        }
                      />
                      <div className="text-[9px] text-muted-foreground">數字小的排前面</div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">同業折扣 (0–1)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={1}
                      step={0.01}
                      value={data.quote_contract_discount ?? ""}
                      placeholder="例：0.65"
                      onChange={(e) =>
                        onChange("quote_contract_discount", e.target.value ? parseFloat(e.target.value) : null)
                      }
                    />
                    <div className="text-[9px] text-muted-foreground">
                      合作社拿幾折 (0.65 = 65 折 / 留空 = 不打折)
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}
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
        {
          key: "cost_price",
          label: "Cost / Quote",
          render: (r) => {
            const priceStr = r.cost_price != null ? `${r.cost_currency ?? ""} ${r.cost_price}` : null;
            if (r.quote_visible) {
              return (
                <span className="inline-flex items-center gap-1 rounded bg-cyan-100 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-800">
                  <Calculator className="h-3 w-3" />
                  {priceStr ?? "未設價"}
                </span>
              );
            }
            return priceStr ? (
              <span className="text-[10px] text-amber-800">{priceStr}</span>
            ) : (
              <span className="text-[10px] text-muted-foreground">—</span>
            );
          },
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
