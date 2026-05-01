// 閒置 3 小時自動登出 (idle timeout, 不是絕對時間)
// Cookie maxAge 在每次 supabase token refresh (~每小時) 都會被 middleware 重設,
// 連續活動 → cookie 持續 rolling 永不過期; 閒置 3h+ → cookie 過期, 下次 request 會被 middleware 導去 /login
export const SESSION_IDLE_SECONDS = 3 * 60 * 60;

// Acumatica session cookie 的名字 (login route 存進去, logout route 拿出來去 ERP /logout, 之後 ERP 過帳的 route 也從這讀)
// httpOnly: true → 前端 JS 讀不到, XSS 偷不走 ERP session
export const ACU_SESSION_COOKIE = "acu-session";
