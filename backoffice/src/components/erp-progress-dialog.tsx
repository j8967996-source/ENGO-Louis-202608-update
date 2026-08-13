"use client";

import { useState, useCallback } from "react";
import { Loader2, CheckCircle2, XCircle, Circle, AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

// 多階段 ERP 過帳的進度顯示
// 用法:
//   const erp = useErpProgress();
//   erp.start(["Saving folio", "Creating AP", "Syncing to Acumatica"]);
//   await ... ; erp.next();
//   await ... ; erp.next();
//   await ... ; erp.success("Posted to ERP (AP00012345)");   // 1.5s 後自動關
//   或 erp.fail("ERP push failed: ...")                       // 使用者手動關
//   或 erp.warn("Created (GL00012345) but still ON HOLD")     // 做完了但有事要講, 使用者手動關
//
// JSX: 把 erp.dialog 放到 component return 任何地方
//
// 為什麼要這個: refund/AP confirm 那條鏈有 3-10s 在等 ERP, 沒有 progress 看起來像當機
//
// warn 跟 fail 的差別: warn = 東西有進 ERP, 只是沒完全到位 (例如傳票建了但 release hold 被擋),
// 重試會產生重複單據; fail = ERP 裡什麼都沒有, 可以安全重試.
// 兩者都不自動關, 逼使用者看到訊息.

type ErpProgressState =
  | { kind: "running"; steps: string[]; current: number }
  | { kind: "success"; steps: string[]; current: number; message?: string }
  | { kind: "warn"; steps: string[]; current: number; message: string }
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

  // 三個結束狀態都保留 current (跑到第幾步).
  // 有些流程會提早結束 (例如收入已經認列過, 根本沒打 ERP), 這時後面的步驟不該畫綠勾.
  const success = useCallback((message?: string) => {
    setState((s) => (s ? { kind: "success", steps: s.steps, current: s.current, message } : s));
    // 1.5s 後自動關
    setTimeout(() => setState(null), 1500);
  }, []);

  const warn = useCallback((message: string) => {
    setState((s) => (s ? { kind: "warn", steps: s.steps, current: s.current, message } : s));
  }, []);

  const fail = useCallback((message: string) => {
    setState((s) => (s ? { kind: "failed", steps: s.steps, current: s.current, message } : s));
  }, []);

  const close = useCallback(() => setState(null), []);

  const dialog = (
    <Dialog open={!!state} onOpenChange={(open) => { if (!open && (state?.kind === "failed" || state?.kind === "warn")) close(); }}>
      <DialogContent showCloseButton={state?.kind === "failed" || state?.kind === "warn"} className="sm:max-w-md">
        <DialogTitle className="text-sm">
          {state?.kind === "success" ? "Done"
            : state?.kind === "warn" ? "Done — needs attention"
            : state?.kind === "failed" ? "Failed"
            : "Processing"}
        </DialogTitle>
        <div className="space-y-2 py-1">
          {state?.steps.map((label, idx) => {
            const status: "pending" | "active" | "done" | "failed" =
              // success / warn: current 那一步也算做完了 (成功結束在該步), 所以是 idx <= current.
              // 沒跑到的步驟維持灰色空心圈 — 不然提早結束的流程會把「Syncing to Acumatica ERP」
              // 這種根本沒執行的步驟也畫成綠勾, 看起來像有推 ERP.
              state.kind === "success" || state.kind === "warn"
                ? idx <= state.current ? "done" : "pending"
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
          {state?.kind === "warn" && (
            <div className="flex items-start gap-2 pt-2 text-xs text-amber-700">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="break-words whitespace-pre-wrap">{state.message}</span>
            </div>
          )}
          {state?.kind === "failed" && (
            <div className="pt-2 text-xs text-red-700 break-words whitespace-pre-wrap">{state.message}</div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );

  return { start, next, success, warn, fail, close, dialog, isRunning: state?.kind === "running" };
}
