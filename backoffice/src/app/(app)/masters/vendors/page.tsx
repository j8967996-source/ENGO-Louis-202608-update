"use client";

import { CrudPage } from "@/components/crud-page";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Vendor {
  id: string;
  vendor: string;
  vendor_name: string;
  request_category: string;
  payment_or_liquidation: string;
  description: string | null;
  active: boolean;
}

export default function VendorsPage() {
  return (
    <CrudPage<Vendor>
      title="Vendors"
      table="vendors"
      columns={[
        { key: "vendor", label: "Vendor" },
        { key: "vendor_name", label: "Vendor Name" },
        { key: "request_category", label: "Request Category" },
        { key: "payment_or_liquidation", label: "Payment or Liquidation" },
        { key: "description", label: "Description", render: (r) => r.description || "-" },
      ]}
      defaultValues={{
        request_category: "El Nido Go & VIP",
        payment_or_liquidation: "Payment Request",
        active: true,
      }}
      orderBy={{ column: "vendor", ascending: true }}
      searchFields={["vendor", "vendor_name", "description"]}
      searchPlaceholder="Search vendor / name / description..."
      renderForm={(data, onChange) => (
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Vendor</Label>
              <Input
                value={data.vendor || ""}
                onChange={(e) => onChange("vendor", e.target.value)}
                placeholder="e.g. DISCVENL"
              />
            </div>
            <div className="space-y-2">
              <Label>Vendor Name</Label>
              <Input
                value={data.vendor_name || ""}
                onChange={(e) => onChange("vendor_name", e.target.value)}
                placeholder="e.g. Discover El Nido"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Request Category</Label>
              <div className="rounded-md border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2 text-sm text-[#6b7280]">
                El Nido Go &amp; VIP
              </div>
            </div>
            <div className="space-y-2">
              <Label>Payment or Liquidation</Label>
              <div className="rounded-md border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2 text-sm text-[#6b7280]">
                Payment Request
              </div>
            </div>
          </div>
          <div className="space-y-2">
            <Label>Description</Label>
            <Input
              value={data.description || ""}
              onChange={(e) => onChange("description", e.target.value)}
              placeholder="e.g. YYYY/MM-ENGO Transportation"
            />
          </div>
        </div>
      )}
    />
  );
}
