// 算出「從現在到 PHT 23:59:59」還剩幾秒, 至少 60 秒
// 用在 cookie maxAge: 隔天 0 點 cookie 自然過期, 強制使用者重新登入
export function secondsUntilEndOfPhtDay(): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const elapsed = get("hour") * 3600 + get("minute") * 60 + get("second");
  return Math.max(60, 86400 - elapsed);
}
