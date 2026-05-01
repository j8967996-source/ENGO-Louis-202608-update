import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Format a Date to YYYY-MM-DD in Philippine time (Asia/Manila, UTC+8).
 * Use this instead of `date.toISOString().split("T")[0]` to avoid UTC shift.
 */
export function toDateStr(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

/**
 * Get today's date as YYYY-MM-DD in Philippine time.
 */
export function todayPH(): string {
  return toDateStr(new Date());
}

// 統一格式: 2026-05-01 14:30 (Asia/Manila), 比 toLocaleString() 更短更一致
export function formatDateTime(input: string | Date | null | undefined): string {
  if (!input) return "-";
  const d = typeof input === "string" ? new Date(input) : input;
  if (isNaN(d.getTime())) return "-";
  const date = d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const time = d.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${date} ${time}`;
}
