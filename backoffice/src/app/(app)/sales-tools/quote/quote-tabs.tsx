"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Zap, Wrench } from "lucide-react";
import { QuickQuote } from "./quick-quote";
import { CustomQuote } from "./custom-quote";

export function QuoteTabs({ admin }: { admin: boolean }) {
  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <div className="flex items-baseline justify-between">
        <div>
          <h1 className="text-lg font-semibold">報價試算</h1>
          <p className="text-xs text-muted-foreground">
            選擇團型、人數、月份，查看建議售價與最低可報底價。
          </p>
        </div>
        {admin && (
          <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100">
            Admin · 可看成本/毛利
          </Badge>
        )}
      </div>

      <Tabs defaultValue="quick">
        <TabsList>
          <TabsTrigger value="quick"><Zap className="mr-1 h-4 w-4" />快速報價</TabsTrigger>
          <TabsTrigger value="custom"><Wrench className="mr-1 h-4 w-4" />客製報價</TabsTrigger>
        </TabsList>
        <TabsContent value="quick" className="mt-3">
          <QuickQuote admin={admin} />
        </TabsContent>
        <TabsContent value="custom" className="mt-3">
          <CustomQuote admin={admin} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
