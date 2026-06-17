// 報名表可編輯設定 — 公開表單(/register)與後台編輯頁共用
// DB(registration_form_config)沒設或缺 key 時, 回退用這份預設值

export interface Bi { zh: string; en: string }
export interface Condition { key: string; zh: string; en: string }
export interface FormConfig {
  title: Bi;
  subtitle: Bi;
  riskDisclosure: Bi;
  conditions: Condition[];
  declaration: Bi;
  consentTitle: Bi;
  consentDesc: Bi;
}

export const DEFAULT_CONFIG: FormConfig = {
  title: {
    zh: "深深愛上愛妮島 ElnidoGo 線上報名表",
    en: "ElnidoGo Online Registration",
  },
  subtitle: {
    zh: "填好基本資料與健康問卷,客服會跟您確認行程。標 * 為必填。",
    en: "Fill in the details and health form; our team will confirm your trip. * required.",
  },
  riskDisclosure: {
    zh: "愛妮島跳島行程包含浮潛、游泳、搭船等水上活動。活動於開放海域進行,具一定風險;若參加者有特定健康狀況(如心臟疾病、癲癇、氣喘、懷孕等),風險可能提高。為保障您的安全,請於報名時主動告知健康狀況。",
    en: "El Nido island-hopping tours include water activities such as snorkeling, swimming, and boat rides, conducted in open sea with inherent risks. If a participant has certain health conditions (e.g., heart disease, epilepsy, asthma, pregnancy), the risk may increase. For your safety, please proactively disclose your health conditions when registering.",
  },
  conditions: [
    { key: "心臟疾病/高或低血壓", zh: "心臟疾病 / 高或低血壓", en: "Heart condition / high or low blood pressure" },
    { key: "癲癇/發作性疾患", zh: "癲癇 / 發作性疾患", en: "Epilepsy / seizure disorder" },
    { key: "氣喘/呼吸道疾病", zh: "氣喘 / 呼吸道疾病", en: "Asthma / respiratory condition" },
    { key: "糖尿病", zh: "糖尿病", en: "Diabetes" },
    { key: "近期手術或受傷/行動不便", zh: "近期手術或受傷 / 行動不便", en: "Recent surgery or injury / limited mobility" },
  ],
  declaration: {
    zh: "我已閱讀上述風險告知,並主動告知所有健康狀況。如未據實告知,相關風險由本人承擔。",
    en: "I have read the risk disclosure above and have proactively declared all my health conditions. If anything is not disclosed truthfully, I bear the associated risks.",
  },
  consentTitle: {
    zh: "您有勾選健康狀況,需簽署「健康同意書」",
    en: "You disclosed a health condition — a signed Health Consent Form is required",
  },
  consentDesc: {
    zh: "請下載並簽名後,用 LINE 傳回給客服,我們收到才算完成報名。",
    en: "Please download, sign, and send it back to us via LINE. Registration is complete once we receive it.",
  },
};

// DB config 可能不完整 → 跟預設淺合併
export function mergeConfig(db: Partial<FormConfig> | null | undefined): FormConfig {
  if (!db) return DEFAULT_CONFIG;
  return {
    title: db.title ?? DEFAULT_CONFIG.title,
    subtitle: db.subtitle ?? DEFAULT_CONFIG.subtitle,
    riskDisclosure: db.riskDisclosure ?? DEFAULT_CONFIG.riskDisclosure,
    conditions: db.conditions?.length ? db.conditions : DEFAULT_CONFIG.conditions,
    declaration: db.declaration ?? DEFAULT_CONFIG.declaration,
    consentTitle: db.consentTitle ?? DEFAULT_CONFIG.consentTitle,
    consentDesc: db.consentDesc ?? DEFAULT_CONFIG.consentDesc,
  };
}
