-- Migration: skip_exact_keywords
-- 目的：當客人訊息「完全等於」這些關鍵字時，AI 不回覆（純粹用作內部觸發詞，例如員工測試或內部代碼）
-- 比對方式為精確等值（trim 後 ===），非 substring。請在 Supabase SQL Editor 中執行。

ALTER TABLE ai_config
  ADD COLUMN IF NOT EXISTS skip_exact_keywords TEXT[] NOT NULL DEFAULT ARRAY[
    '海龜團行程表',
    '房間驚喜佈置',
    '房間佈置',
    '房間升級介紹',
    'ENGOTOUR',
    '經典推薦團行程表',
    '海人玩水團行程表',
    '建議航班時間',
    '航班建議',
    '旅館選擇',
    '行程加購',
    '住宿挑選建議',
    'FunDive',
    'DSD',
    'Miniloc代訂說明',
    '代訂說明',
    'proposal',
    '自潛說明'
  ];
