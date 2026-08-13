-- ============================================================
-- gl_entries.erp_batch_nbr — Acumatica GL 傳票號碼
-- ============================================================
--
-- 為什麼需要這支:
--   Reconciliation > Sales Remittance 有一欄「傳票號碼」, 程式也一直在讀寫
--   gl_entries.erp_batch_nbr, 但這個欄位從來沒有被建立過 —
--   gl_entries / gl_entry_lines 不在 repo 的 schema 檔裡 (是直接在 Supabase 上開的),
--   當初就漏了這一欄.
--
--   結果是 PostgREST 回 42703 (column does not exist), 而程式兩邊都沒有接 error:
--     - 寫入 (folio-tab / sales-remittance-tab): 靜默失敗, 號碼從來沒存進去
--     - 讀取 (sales-remittance-tab fetchData): 整個 query 失敗 -> voucherMap 是空的
--   所以那一欄永遠顯示 "-".
--
--   注意: sales_remittances 上有一個同名欄位 (見 supabase-backoffice-schema.sql),
--   那是不同的東西 (整批匯款單的號碼), 不要混淆.
--
-- 補完之後: payment confirm / 批次匯款對帳 / 收入認列 推 ERP 成功時,
-- 會把 Acumatica 回傳的 BatchNbr 寫回這裡, 對帳表就讀得到了.
--
-- 既有資料: 執行當下 gl_entries 有 87 筆, 全部會是 NULL.
--   那些是加這欄之前推上去的, 程式補不回來 — 需要的話要從 Acumatica
--   依 description (booking number + 日期) 人工對回來.

ALTER TABLE gl_entries ADD COLUMN IF NOT EXISTS erp_batch_nbr TEXT;

COMMENT ON COLUMN gl_entries.erp_batch_nbr IS
  'Acumatica GL BatchNbr (例: 000123). 推 ERP 成功後由前端寫回, 供對帳表顯示.';

-- gl_entry_lines.folio_line_id 之後仍可能拿來做 GL 層的反查, 補個索引不吃虧.
CREATE INDEX IF NOT EXISTS idx_gl_entry_lines_folio_line
  ON gl_entry_lines(folio_line_id);


-- ------------------------------------------------------------
-- folio_lines.erp_ref_nbr 語意擴充 (欄位早就存在, 這裡只改註解)
-- ------------------------------------------------------------
--
-- 原本只有退款會寫這欄 (AP ReferenceNbr), 註解也寫死是 "AP ref for refunds".
-- 現在付款確認 / 批次匯款對帳成功時, 也會把 GL BatchNbr 寫進來.
--
-- 為什麼共用同一欄而不另開一欄:
--   一筆 folio line 只會對應到一張 ERP 單據 — payment 走 GL, refund 走 AP,
--   互斥. 共用一欄, Folio 面板和對帳表就都能直接讀 line.erp_ref_nbr,
--   不用再繞 gl_entry_lines -> gl_entries 兩段查詢.

COMMENT ON COLUMN folio_lines.erp_ref_nbr IS
  '這筆 folio line 對應的 ERP 單據號碼: payment = GL BatchNbr, refund = AP ReferenceNbr';
