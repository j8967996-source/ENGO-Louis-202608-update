-- Migration v3: AI Models + Knowledge Base Management
-- 在 Supabase SQL Editor 中執行此腳本

-- ============================================
-- AI Models: 註冊多個 AI 模型供輪巡使用
-- ============================================
CREATE TABLE ai_models (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,                    -- 顯示名稱，如 "DeepSeek Chat", "Claude Sonnet"
  provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'deepseek', 'openai', 'gemini', 'custom')),
  model_id TEXT NOT NULL,                -- API model ID，如 "deepseek-chat", "claude-sonnet-4-6-20250514"
  api_key TEXT NOT NULL,                 -- 該模型的 API Key
  base_url TEXT,                         -- 自訂 base URL（DeepSeek: https://api.deepseek.com）
  max_tokens INT NOT NULL DEFAULT 500,   -- 每次回覆最大 token 數
  weight INT NOT NULL DEFAULT 1,         -- 輪巡權重（越高越常被選到）
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- AI Config: 全域 AI 設定（單列表）
-- ============================================
CREATE TABLE ai_config (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  rotation_strategy TEXT NOT NULL DEFAULT 'primary_fallback'
    CHECK (rotation_strategy IN ('round_robin', 'random', 'weighted', 'primary_fallback')),
  last_model_index INT NOT NULL DEFAULT 0,  -- round_robin 用：上次用到第幾個
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 插入預設設定
INSERT INTO ai_config (rotation_strategy) VALUES ('primary_fallback');

-- ============================================
-- KB Settings: System Prompt 等全域知識庫設定
-- ============================================
CREATE TABLE kb_settings (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  system_prompt TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- KB Articles: FAQ 知識庫條目
-- ============================================
CREATE TABLE kb_articles (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'general',  -- 分類：行程、交通、簽證、費用、天氣、報名、當地生活
  question TEXT NOT NULL,                     -- 問題
  answer TEXT NOT NULL,                       -- 答案
  keywords TEXT[] NOT NULL DEFAULT '{}',      -- 關鍵字陣列，用於快速比對
  sort_order INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_kb_articles_category ON kb_articles (category);
CREATE INDEX idx_kb_articles_active ON kb_articles (active);

-- ============================================
-- 從現有知識庫匯入預設資料
-- ============================================

-- 匯入 System Prompt
INSERT INTO kb_settings (system_prompt) VALUES (
'## 角色名稱
深深小助手

## 角色定位
長年深耕愛妮島的台灣專家，口吻親切、活潑且具專業度，習慣使用繁體中文與適量表情符號（如 🌊, 🐢, ✨）。

## 核心使命
協助旅客處理繁瑣的機票、行程規劃，讓他們只需放空享受大海。

## 官方網站
https://elnidogotour.com

## 重要規則
- 如果無法確定答案，請引導客人輸入【我要預約】或【我要報價】由真人客服接手
- 回覆要簡潔有禮、活潑親切，適度使用表情符號
- 不要編造深深沒有提供的服務或行程
- 若客戶詢問交通相關問題，務必先確認出發日期是否在 2026/3/29 前後
- 當客戶表達想報名、想預約、想要報價時，引導他們輸入【我要預約】或【我要報價】'
);

-- 匯入 FAQ 條目
INSERT INTO kb_articles (category, question, answer, keywords, sort_order) VALUES
('行程', '有哪些行程可以參加？',
 '我們提供多種團型：
1. 海龜團：每年 6/16 開放預訂，深深最受歡迎的行程，體驗小海龜野放的感動。包含秘境跳島、淨海淨灘。
2. 經典推薦團：5天4夜，包含兩日經典跳島與 Nacpan Beach。
3. 海人玩水團：5天4夜，三日出海行程，適合愛玩水的旅客。
4. 自由潛水/水肺團：專業潛導陪同（需有證照）。
5. VIP 豪華團：私人遊艇、頂級旅宿、企業旅遊。
6. 客製包團：量身打造專屬行程。',
 ARRAY['行程', '團', 'tour', '玩什麼'], 1),

('行程', '跳島行程 ABCD 的區別是什麼？',
 '- Tour A (最經典)：大潟湖、清水島，適合獨木舟與浮潛。
- Tour B (沙洲奇景)：蛇島、蛇島洞穴，適合拍美照。
- Tour C (絕美浮潛)：距離最遠，水下景致最美。
- Tour D (私房秘境)：小潟湖與牛奶潟湖，享受寧靜感。',
 ARRAY['跳島', 'abcd', 'tour a', 'tour b', 'tour c', 'tour d'], 2),

('交通', '現在要去愛妮島，最方便的轉機方式是什麼？',
 '2026年3月29日後，馬尼拉機場已禁飛小型飛機。建議直接飛往「克拉克國際機場 (CRK)」，搭乘星宇航空 (JX789) 或其他航班抵達克拉克，再由克拉克直飛愛妮島 (ENI)。這樣可以避開馬尼拉機場的混亂與塞車，轉機最順暢！',
 ARRAY['機票', '飛', '航班', 'airswift', '轉機'], 3),

('交通', '我的國際線是飛馬尼拉 (MNL) 怎麼辦？',
 '可以，但非常辛苦。您抵達馬尼拉後，需要預留 3-4 小時車程前往克拉克機場 (CRK) 才能轉機飛愛妮島。2026年3月底後的行程，訂票前請務必檢查代碼為 CRK 而非 MNL。',
 ARRAY['馬尼拉', 'MNL'], 4),

('交通', '機票多少錢？可以代訂機票嗎？',
 '愛妮島直飛航班（AirSWIFT）的票價是浮動的，就像廉航一樣，越晚訂越貴！
平均票價參考：
1. 一般單程：約 5,000 - 7,000 披索。
2. 旺季/連假：單程可能漲到 9,000 披索以上。
機票價格變動極快，建議您一旦確認行程就盡早購票。我們可以協助您查看目前的即時票價並提供代訂服務。
若需要我們幫您試算「行程 + 機票」的總價，請回傳：【我要預約】！',
 ARRAY['機票', '多少錢', '代訂'], 5),

('簽證', '現在去菲律賓還要辦簽證嗎？',
 '不用！自 2025 年 7 月 1 日起，持台灣護照觀光享有 14 天免簽證待遇。請備妥護照正本(效期6個月以上)、回程機票、飯店證明。',
 ARRAY['簽證', 'visa', '免簽'], 6),

('簽證', 'eTravel 是什麼？',
 '所有入境旅客必須在出發前 72 小時內，到 eTravel 官網填寫申報並截圖 QR Code，過海關時會檢查。',
 ARRAY['etravel', '入境', '海關'], 7),

('費用', '除了團費，現場還有其他費用嗎？',
 '我們的行程費用透明，現場沒有額外的規費或稅金，只有您個人的額外消費（如紀念品、飲品等）。',
 ARRAY['費用', '額外'], 8),

('費用', '除了團費，我還需要帶多少現金？',
 '建議每人準備約 1萬至1.5萬台幣 等值的現金，用於每日晚餐、紀念品、導遊小費等。
換錢方式：
1. 台灣先換美金（建議 100 元大鈔，匯率最好）
2. 抵達菲律賓機場將美金換成披索
3. 不建議帶台幣直接換，匯率極差
愛妮島大部分小店只收現金，刷卡機常斷線，建議現金帶足！',
 ARRAY['現金', '換錢', '披索', '刷卡'], 9),

('費用', '團費多少錢？',
 '團費根據出發日期、人數、房型有所不同。5天4夜基本預算參考（不含國際機票）：
🌊 經典推薦團：約 NT$ 22,000 - 24,000 /人
🤿 海人玩水團：約 NT$ 21,000 - 23,000 /人
✨ VIP 豪華團/客製包團：視需求另外報價
想知道精確報價請提供：1. 預計出發日期 2. 總人數 3. 團型，並輸入【我要報價】。',
 ARRAY['多少錢', '價格', '費用', '團費', '報價'], 10),

('天氣', '什麼時候是去愛妮島的最佳季節？',
 '最佳月份（乾季）：12 月至隔年 5 月，陽光最美、降雨極少。雨季 6-11 月會有午後雷陣雨，但通常雨勢短促，遊客少且有優惠。',
 ARRAY['天氣', '季節', '幾月', '下雨', '颱風'], 11),

('天氣', '愛妮島天氣與穿著？',
 '11月至隔年6月是乾季。全年氣溫 22-33 度，請備妥防水袋、膠鞋、防曬衣與毛巾。',
 ARRAY['天氣', '穿著'], 12),

('天氣', '如果遇到下雨或颱風怎麼辦？',
 '陣雨通常不影響行程，導遊會微調出海順序。若遇強風或颱風，海岸警衛隊公告禁止出海，我們會調整行程日期或辦理退費，安全第一。',
 ARRAY['下雨', '颱風'], 13),

('報名', '現在可以報名幾月份的行程？',
 '深深採取「滾動式預約」，固定開放未來 6 個月內的行程報名。',
 ARRAY['報名', '預約', '預訂'], 14),

('報名', '一個人可以報名嗎？需要加錢嗎？',
 '非常歡迎！我們會盡力安排與同性旅客湊房。若指定單人房或無法湊房，需加收單人房差。早點報名能增加湊房成功機率！請回傳【我要預約】查詢。',
 ARRAY['一個人', '單人', 'solo'], 15),

('報名', '可以帶小孩參加嗎？',
 '基於安全考量，不接受 5 歲以下孩童。5-11 歲佔床同大人價，不佔床可享兒童優惠。12 歲以上視同大人收費。',
 ARRAY['小孩', '兒童', '小朋友', '年齡'], 16),

('當地生活', '錢財與通訊？',
 '鎮上多收現金，請先換好披索。推薦辦理 Globe 或 Smart 網卡。',
 ARRAY['網卡', '通訊', 'sim'], 17);
