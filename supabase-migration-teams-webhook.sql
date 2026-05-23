-- Migration: 新增 Microsoft Teams Webhook URL
-- 目的：將「客服群組通知」(轉真人 / AI 不確定 / AI 失敗 / Cloudbeds 訂房) 雙軌推到 Teams，
--       避免 LINE 月推播額度耗盡。LINE 推送仍保留。
-- 在 Supabase SQL Editor 中執行此腳本

ALTER TABLE ai_config
  ADD COLUMN IF NOT EXISTS teams_webhook_url TEXT DEFAULT NULL;

-- 之後在 Supabase Editor 執行（請貼上你的 Power Automate URL，注意整段含 sig 都要在引號內）：
--   UPDATE ai_config
--   SET teams_webhook_url = 'https://default1e9dcaf131a74538b2813ff15d9f7f.b4.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/.../triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=...';
