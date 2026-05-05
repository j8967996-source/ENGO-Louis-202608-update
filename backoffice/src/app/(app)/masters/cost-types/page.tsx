"use client";

import { CrudPage } from "@/components/crud-page";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface CostType {
  id: string;
  cost_type: string;
  debit_account: string;
  debit_sub_account: string;
  active: boolean;
}

export default function CostTypesPage() {
  return (
    <CrudPage<CostType>
      title="Cost Types"
      table="cost_types"
      columns={[
        { key: "cost_type", label: "Cost Type" },
        { key: "debit_account", label: "Debit Account" },
        { key: "debit_sub_account", label: "Debit Sub Account" },
      ]}
      defaultValues={{ active: true }}
      orderBy={{ column: "cost_type", ascending: true }}
      searchFields={["cost_type", "debit_account", "debit_sub_account"]}
      searchPlaceholder="Search cost type / account..."
      renderForm={(data, onChange) => (
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>Cost Type</Label>
            <Input
              value={data.cost_type || ""}
              onChange={(e) => onChange("cost_type", e.target.value)}
              placeholder="e.g. Transportation"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Debit Account</Label>
              <Input
                value={data.debit_account || ""}
                onChange={(e) => onChange("debit_account", e.target.value)}
                placeholder="e.g. 50160"
              />
            </div>
            <div className="space-y-2">
              <Label>Debit Sub Account</Label>
              <Input
                value={data.debit_sub_account || ""}
                onChange={(e) => onChange("debit_sub_account", e.target.value)}
                placeholder="e.g. 000-000-G07"
              />
            </div>
          </div>
        </div>
      )}
    />
  );
}
