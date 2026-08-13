-- ============================================================
-- bookings.revenue_erp_ref_nbr — 收入認列傳票號碼
-- ============================================================
--
-- 前置: 請先跑 supabase-migration-gl-erp-batch-nbr.sql (兩支可以一起貼, 順序不影響).
--
-- 為什麼需要這支:
--   收入認列 (Revenue Recognition) 推到 Acumatica 之後, 回傳的 GL BatchNbr
--   原本「完全沒有存」— 程式拿到就丟掉了. 所以 Booking 頁和 Reconciliation >
--   Revenue Recognition 都無法顯示這張傳票的號碼.
--
-- 為什麼放在 bookings 而不是繞 gl_entries:
--   收入認列是「booking 層級」的事件 — 一個 booking 認列一次, 批次的話一張 GL
--   涵蓋多個 booking, 每個 booking 都對應到同一個號碼.
--
--   理論上可以從 gl_entries.erp_batch_nbr 反查:
--     bookings -> folio_lines -> gl_entry_lines.folio_line_id -> gl_entries
--   但同一筆 folio_line 會同時掛在「收款傳票」和「收入認列傳票」兩張上,
--   要分辨還得再靠 description 字串過濾, 繞三段又有歧義.
--   直接存在 booking 上, 那兩個畫面本來就在撈 bookings, 讀取零成本也沒有歧義.
--
--   (gl_entries.erp_batch_nbr 仍然會寫, 那是傳票自己的號碼, 用途不同.)
--
-- 既有資料: 全部會是 NULL.
--   已經認列過的 booking 沒有留下號碼, 補不回來 — 這是預期的, 不需要回填.

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS revenue_erp_ref_nbr TEXT;

COMMENT ON COLUMN bookings.revenue_erp_ref_nbr IS
  '收入認列的 Acumatica GL BatchNbr. 批次認列時, 同一批 booking 會寫入同一個號碼.';
