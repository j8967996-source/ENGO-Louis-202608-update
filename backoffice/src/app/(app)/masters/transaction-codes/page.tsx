"use client";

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
import { Badge } from "@/components/ui/badge";

interface TransactionCode {
  id: string;
  code: string;
  name: string;
  type: string;
  debit_account: string | null;
  debit_subaccount: string | null;
  credit_account: string | null;
  credit_subaccount: string | null;
  active: boolean;
}

export default function TransactionCodesPage() {
  return (
    <CrudPage<TransactionCode>
      title="Transaction Codes"
      table="transaction_codes"
      columns={[
        { key: "code", label: "Code" },
        { key: "name", label: "Name" },
        {
          key: "type",
          label: "Type",
          render: (r) => (
            <Badge variant={r.type === "revenue" ? "default" : "secondary"}>
              {r.type === "remittance-prepay" ? "Remittance-prepay"
                : r.type === "remittance-final" ? "Remittance-final"
                : r.type}
            </Badge>
          ),
        },
        {
          key: "debit_account",
          label: "Debit",
          render: (r) =>
            r.debit_account
              ? `${r.debit_account}${r.debit_subaccount ? ` / ${r.debit_subaccount}` : ""}`
              : "-",
        },
        {
          key: "credit_account",
          label: "Credit",
          render: (r) =>
            r.credit_account
              ? `${r.credit_account}${r.credit_subaccount ? ` / ${r.credit_subaccount}` : ""}`
              : "-",
        },
      ]}
      defaultValues={{ type: "revenue", active: true }}
      orderBy={{ column: "code", ascending: true }}
      searchFields={["code", "name", "type"]}
      searchPlaceholder="Search code / name / type..."
      renderForm={(data, onChange) => (
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Code</Label>
              <Input
                value={data.code || ""}
                onChange={(e) => onChange("code", e.target.value)}
                placeholder="e.g. CASH"
              />
            </div>
            <div className="space-y-2">
              <Label>Name</Label>
              <Input
                value={data.name || ""}
                onChange={(e) => onChange("name", e.target.value)}
                placeholder="e.g. Cash Payment"
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Type</Label>
            <Select
              value={data.type || "revenue"}
              onValueChange={(v) => onChange("type", v)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="revenue">Revenue</SelectItem>
                <SelectItem value="payment">Payment</SelectItem>
                <SelectItem value="refund">Refund</SelectItem>
                <SelectItem value="remittance-prepay">Remittance-prepay</SelectItem>
                <SelectItem value="remittance-final">Remittance-final</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Debit Account</Label>
              <Input
                value={data.debit_account || ""}
                onChange={(e) => onChange("debit_account", e.target.value)}
                placeholder="e.g. 1010"
              />
            </div>
            <div className="space-y-2">
              <Label>Debit Sub-Account</Label>
              <Input
                value={data.debit_subaccount || ""}
                onChange={(e) => onChange("debit_subaccount", e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Credit Account</Label>
              <Input
                value={data.credit_account || ""}
                onChange={(e) => onChange("credit_account", e.target.value)}
                placeholder="e.g. 4100"
              />
            </div>
            <div className="space-y-2">
              <Label>Credit Sub-Account</Label>
              <Input
                value={data.credit_subaccount || ""}
                onChange={(e) => onChange("credit_subaccount", e.target.value)}
              />
            </div>
          </div>
        </div>
      )}
    />
  );
}
