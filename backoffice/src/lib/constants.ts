// 集中放會被多處引用的常數, 避免 hard-code 散落各檔案.
//
// 目前使用情境:
// - 預設 GL 科目: 當 transaction_codes 主檔沒設定 debit/credit account 時的 fallback
// - 預設 sub-account: 同上, 對應 fallback 的子科目格式
// - 附件上傳大小上限: 前端擋 + API route 再擋一次

// Bill 附件上傳的總大小上限.
//
// Vercel serverless function 的 request body 硬上限是 4.5MB, 超過會在「進到我們的
// route 之前」就被平台擋掉 — 回傳的不是 JSON, 前端 res.json() 會直接 throw,
// 使用者只會看到一個看不懂的 parse 錯誤.
//
// 所以抓 4MB 留 headroom 給 multipart 的 boundary/header 開銷跟 refNbr 等欄位,
// 在前端就先擋下來並給出看得懂的訊息.
//
// 注意這是「這一次送出的所有檔案加總」, 不是單檔 — 附件是一次打包送的.
export const ATTACHMENT_MAX_TOTAL_BYTES = 4 * 1024 * 1024;

// Acumatica GL 預設科目 — 只在 transaction_codes 沒指定時 fallback 用.
// 一般情況下實際科目從 transaction_codes 主檔的 debit_account / credit_account 來.
export const DEFAULT_GL_ACCOUNT = {
  // Accounts Receivable / 應收帳款 — Revenue / Payment 走這個 debit
  REVENUE_DEBIT: "20500",
  // Sales Revenue / 銷貨收入 — Revenue 認列走這個 credit
  REVENUE_CREDIT: "40120",
} as const;

// 預設子科目 (sub-account) — Acumatica 子科目分隔符號跟段數視 ERP 設定而定,
// 這邊是 ENGO 目前用的「空」格式.
export const DEFAULT_SUB_ACCOUNT = {
  // 8 位純零 (folio_line 寫入時用) — 跟 ENGO 帳簿其他舊資料對齊
  EIGHT_ZEROS: "000000000",
  // 三段式空值 — 給 GL push 用, 對應 sub-account dimensions: branch-dept-product
  THREE_DASH: "000-000-000",
} as const;
