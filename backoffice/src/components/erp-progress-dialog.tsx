"use client";

import { useState, useCallback } from "react";
import { Loader2, CheckCircle2, XCircle, Circle } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

// 多階段 ERP 過帳的進度顯示
// 用法:
//   const erp = useErpProgress();
//   erp.start(["Saving folio", "Creating AP", "Syncing to Acumatica"]);
//   await ... ; erp.next();
//   await ... ; erp.next();
//   await ... ; erp.success("Posted to ERP (AP00012345)");   // 1.5s 後自動關
//   或 erp.fail("ERP push failed: ...")                       // 使用者手動關
//
// JSX: 把 erp.dialog 放到 component return 任何地方
//
// 為什麼要這個: refund/AP confirm 那條鏈有 3-10s 在等 ERP, 沒有 progress 看起來像當機

type ErpProgressState =
  | { kind: "running"; steps: string[]; current: number }
  | { kind: "success"; steps: string[]; message?: string }
  | { kind: "failed"; steps: string[]; current: number; message: string }
  | null;

export function useErpProgress() {
  const [state, setState] = useState<ErpProgressState>(null);

  const start = useCallback((steps: string[]) => {
    setState({ kind: "running", steps, current: 0 });
  }, []);

  const next = useCallback(() => {
    setState((s) => {
      if (s?.kind !== "running") return s;
      return { ...s, current: s.current + 1 };
    });
  }, []);

  const success = useCallback((message?: string) => {
    setState((s) => {
      if (!s) return s;
      return { kind: "success", steps: s.kind === "running" ? s.steps : s.steps, message };
    });
    // 1.5s 後自動關
    setTimeout(() => setState(null), 1500);
  }, []);

  const fail = useCallback((message: string) => {
    setState((s) => {
      if (!s) return s;
      const current = s.kind === "running" ? s.current : 0;
      const steps = s.kind === "running" ? s.steps : s.steps;
      return { kind: "failed", steps, current, message };
    });
  }, []);

  const close = useCallback(() => setState(null), []);

  const dialog = (
    <Dialog open={!!state} onOpenChange={(open) => { if (!open && state?.kind === "failed") close(); }}>
      <DialogContent showCloseButton={state?.kind === "failed"} className="sm:max-w-md">
        <DialogTitle className="text-sm">
          {state?.kind === "success" ? "Done" : state?.kind === "failed" ? "Failed" : "Processing"}
        </DialogTitle>
        <div className="space-y-2 py-1">
          {state?.steps.map((label, idx) => {
            const status: "pending" | "active" | "done" | "failed" =
              state.kind === "success" ? "done"
              : state.kind === "running"
                ? idx < state.current ? "done" : idx === state.current ? "active" : "pending"
              : state.kind === "failed"
                ? idx < state.current ? "done" : idx === state.current ? "failed" : "pending"
              : "pending";
            return (
              <div key={idx} className="flex items-center gap-2.5 text-sm">
                {status === "done"   && <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />}
                {status === "active" && <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" />}
                {status === "failed" && <XCircle className="h-4 w-4 text-red-600 shrink-0" />}
                {status === "pending"&& <Circle className="h-4 w-4 text-gray-300 shrink-0" />}
                <span className={
                  status === "done"   ? "text-gray-600"
                  : status === "active" ? "text-gray-900 font-medium"
                  : status === "failed" ? "text-red-700 font-medium"
                  : "text-gray-400"
                }>{label}</span>
              </div>
            );
          })}
          {state?.kind === "success" && state.message && (
            <div className="pt-2 text-xs text-green-700">{state.message}</div>
          )}
          {state?.kind === "failed" && (
            <div className="pt-2 text-xs text-red-700 break-words whitespace-pre-wrap">{state.message}</div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );

  return { start, next, success, fail, close, dialog, isRunning: state?.kind === "running" };
}
