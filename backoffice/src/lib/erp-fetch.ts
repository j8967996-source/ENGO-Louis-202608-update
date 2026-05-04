import { toast } from "sonner";

// 包過 fetch 給所有 /api/erp/* 用
// 401 + ACU_SESSION_REQUIRED 自動 toast + 跳轉登入頁
// 其他錯誤就直接還給呼叫端自己處理
export async function erpFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status === 401) {
    try {
      const data = await res.clone().json();
      if (data?.error === "ACU_SESSION_REQUIRED") {
        toast.error(data.message || "ERP 連線過期, 請重新登入");
        setTimeout(() => { window.location.href = "/login"; }, 1500);
      }
    } catch {
      /* response 不是 JSON, 不處理 */
    }
  }
  return res;
}
