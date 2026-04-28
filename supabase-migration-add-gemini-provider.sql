-- Migration: Add 'gemini' as an allowed provider for ai_models
-- 在 Supabase SQL Editor 中執行此腳本

ALTER TABLE ai_models DROP CONSTRAINT ai_models_provider_check;

ALTER TABLE ai_models
  ADD CONSTRAINT ai_models_provider_check
  CHECK (provider IN ('anthropic', 'deepseek', 'openai', 'gemini', 'custom'));
