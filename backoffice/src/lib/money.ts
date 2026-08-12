// 金額格式化（帶幣別）
// service_item_prices.currency 目前會出現 TWD / PHP 兩種（schema 預設值是 PHP），
// 報價訊息一律要照著 row 的幣別顯示，不能寫死 NT$。
// LINE bot 端的 lib/money.js 是同一份規則，改這裡記得一起改。

const CURRENCY_PREFIX: Record<string, string> = { TWD: "NT$", PHP: "PHP " };

export function money(amount: number | null | undefined, currency?: string | null): string {
  const code = String(currency || "TWD").toUpperCase();
  const prefix = CURRENCY_PREFIX[code] ?? `${code} `;
  return `${prefix}${Number(amount || 0).toLocaleString("en-US")}`;
}