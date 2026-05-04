"use client";

import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { SalesRemittanceTab } from "@/components/reconciliation/sales-remittance-tab";
import { RevenueRecognitionTab } from "@/components/reconciliation/revenue-recognition-tab";

export default function ReconciliationPage() {
  return (
    <div className="p-6 space-y-4">
      <h1 className="text-xl font-semibold text-[#111827]">Reconciliation</h1>
      <Tabs defaultValue="sales-remittance">
        <TabsList>
          <TabsTrigger value="sales-remittance">Sales Remittance</TabsTrigger>
          <TabsTrigger value="revenue-recognition">Revenue Recognition</TabsTrigger>
        </TabsList>
        <TabsContent value="sales-remittance">
          <SalesRemittanceTab />
        </TabsContent>
        <TabsContent value="revenue-recognition">
          <RevenueRecognitionTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
