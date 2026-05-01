import { useEffect } from "react";

// 表單有未存改動時, 關掉 / 重整 / 切走分頁會跳瀏覽器原生提示
// 注意: 同站內的 Next.js 路由切換 (push/replace) 不會觸發, 那個要另外做攔截
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    function handler(e: BeforeUnloadEvent) {
      e.preventDefault();
      // 設了 returnValue 才會跳
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
}
