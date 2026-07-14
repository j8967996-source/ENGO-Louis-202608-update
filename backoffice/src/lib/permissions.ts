// 角色定義 + 路由權限 map
// 注意: 這只是 Next.js 層的擋牆, RLS 還沒做, service_role key 可繞過
export const ROLES = ["admin", "tour_guide", "customer_service", "accountant", "viewer"] as const;
export type Role = (typeof ROLES)[number];

// 給選單顯示用的標籤
export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  tour_guide: "Tour Guide",
  customer_service: "Customer Service",
  accountant: "Accountant",
  viewer: "View Only",
};

// 各路徑前綴允許的角色 (前綴比對, 越長越優先)
// 沒列到的路徑視為「全部已登入者都能進」(例: 首頁 /, /bookings)
// viewer 全部可進但不在任何 ACTION_RULES 裡 → 自然就是純讀
const ROUTE_RULES: { prefix: string; allowed: Role[] }[] = [
  { prefix: "/dashboard",              allowed: ["admin"] },   // 儀表板: 只給 admin
  { prefix: "/reports",                allowed: ["admin"] },   // 報表產生器: 只給 admin
  { prefix: "/registrations/form-settings", allowed: ["admin", "customer_service"] },  // 編輯表單
  { prefix: "/registrations",          allowed: ["admin", "customer_service", "viewer"] },  // 線上報名
  // Masters: 細部規則先列, 越長越優先
  { prefix: "/masters/users",          allowed: ["admin", "tour_guide", "customer_service", "accountant", "viewer"] },
  { prefix: "/masters/guides",         allowed: ["admin", "tour_guide", "viewer"] },
  { prefix: "/masters/ai-models",      allowed: ["admin", "viewer"] },
  { prefix: "/masters/knowledge-base", allowed: ["admin", "customer_service", "viewer"] },
  // 其他 masters (tour-types, service-items, pricing, transaction-codes, vendors, hotels, cost-types, templates)
  { prefix: "/masters",                allowed: ["admin", "accountant", "viewer"] },
  { prefix: "/bills",                  allowed: ["admin", "tour_guide", "accountant", "viewer"] },
  { prefix: "/reconciliation",         allowed: ["admin", "accountant", "viewer"] },
  // Chat Management: 全角色都能進
  { prefix: "/chat-management",        allowed: ["admin", "tour_guide", "customer_service", "accountant", "viewer"] },
  { prefix: "/groups",                 allowed: ["admin", "tour_guide", "customer_service", "viewer"] },
  { prefix: "/sales-tools",            allowed: ["admin", "customer_service", "accountant", "viewer"] },
];

export function canAccessPath(role: Role | null | undefined, pathname: string): boolean {
  if (!role) return false;
  // 找最長 (最具體) 的 match
  const match = ROUTE_RULES
    .filter((r) => pathname === r.prefix || pathname.startsWith(r.prefix + "/"))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (!match) return true; // 沒規則 → 預設放行
  return match.allowed.includes(role);
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

// ----- Action-level 權限 -----
// 路由是「能不能進這頁」, action 是「進去後能不能按這顆按鈕」
export type Action =
  | "booking.create"
  | "booking.delete"
  | "booking.bind"       // 綁定/解除訂單對應的 LINE 客人 (影響 AI 報名前/後判斷)
  | "booking.itinerary.write" // 上傳 / 刪除訂單行程表 PNG (導遊只能下載查看)
  | "group.create"
  | "group.delete"
  | "folio.add"          // + Remittance / Refund / Revenue / Discount / Quick Payment
  | "folio.confirm"      // 把 on_hold/pending 過帳成 posted (對外送 ERP)
  | "folio.void"         // Void / Reverse / Delete (line)
  | "master.users.write" // Users 頁: 新增 / 改 username / role / 刪除 (HTT 自己的另外處理)
  | "master.guides.write"// Guides 頁: 新增 + 編輯
  | "master.guides.delete"; // Guides 頁: 刪除 (避免兩個導遊互刪)

const ACTION_RULES: Record<Action, Role[]> = {
  "booking.create":       ["admin", "customer_service"],
  "booking.delete":       ["admin"],
  "booking.bind":         ["admin", "customer_service"],
  "booking.itinerary.write": ["admin", "customer_service"],
  "group.create":         ["admin", "customer_service"],
  "group.delete":         ["admin"],
  "folio.add":            ["admin", "tour_guide", "customer_service", "accountant"],
  "folio.confirm":        ["admin", "accountant"],
  "folio.void":           ["admin", "accountant"],
  "master.users.write":   ["admin"],
  "master.guides.write":  ["admin", "tour_guide"],
  "master.guides.delete": ["admin"],
};

export function can(role: Role | null | undefined, action: Action): boolean {
  if (!role) return false;
  return ACTION_RULES[action].includes(role);
}
