"use client";

import { useEffect } from "react";

// Next.js 15 app router 的 error boundary
// 任何 (app)/ 底下的頁面 throw 都會被這個 catch, 不會白屏
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // 之後接 Sentry 之類就在這裡 sendError(error)
    console.error("[App error]", error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <div className="text-4xl">😵</div>
      <h2 className="text-lg font-semibold text-[#111827]">發生了一點問題</h2>
      <p className="max-w-md text-sm text-[#6b7280]">
        {error.message || "頁面載入失敗"}
      </p>
      {error.digest && (
        <p className="text-[10px] text-[#9ca3af]">錯誤代碼: {error.digest}</p>
      )}
      <div className="flex gap-2">
        <button
          onClick={reset}
          className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e]"
        >
          重試
        </button>
        <a
          href="/"
          className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm text-[#6b7280] hover:bg-[#f3f4f6]"
        >
          回首頁
        </a>
      </div>
    </div>
  );
}
