// ============================================
// 金額格式化（帶幣別）
// service_item_prices.currency 目前會出現 TWD / PHP 兩種（schema 預設值是 PHP），
// 報價訊息一律要照著 row 的幣別顯示，不能寫死 NT$。
// 後台 backoffice/src/lib/money.ts 是同一份規則的 TS 版，改這裡記得一起改。
// ============================================

const CURRENCY_PREFIX = { TWD: "NT$", PHP: "PHP " };

/**
 * @param {number|null|undefined} amount
 * @param {string} [currency] ISO 幣別代碼，預設 TWD
 */
function money(amount, currency) {
  const code = String(currency || "TWD").toUpperCase();
  const prefix = CURRENCY_PREFIX[code] || `${code} `;
  return `${prefix}${Number(amount || 0).toLocaleString("en-US")}`;
}

module.exports = { money };