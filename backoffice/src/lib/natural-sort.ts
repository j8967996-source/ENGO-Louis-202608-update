/**
 * 自然排序：把字串裡的數字當數字比，例如 ["S1", "S10", "S2"] → ["S1", "S2", "S10"]
 * 用 Intl.Collator 的 numeric 模式，比手寫 regex 拆解更穩
 */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * 依 .code 欄位做自然排序（不修改原陣列）
 * 用於 tour_types、其他有 code 欄位的主檔
 */
export function naturalSortByCode<T extends { code: string }>(arr: T[]): T[] {
  return [...arr].sort((a, b) => naturalCompare(a.code, b.code));
}
