"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

// auth_user_id → display_name 對照表
// 來源: v_audit_user view (audit-fields migration 建的)
// 用途: 把 audit 欄位 (created_by/updated_by 是 UUID) 轉成可顯示的名字
//
// 一個 backoffice 通常只有十幾個使用者, mount 撈一次就夠
export function useUserMap() {
  const [map, setMap] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    const supabase = createClient();
    supabase
      .from("v_audit_user")
      .select("id, display_name")
      .then(({ data }: { data: { id: string; display_name: string }[] | null }) => {
        const m = new Map<string, string>();
        (data || []).forEach((u) => {
          if (u.id) m.set(u.id, u.display_name || "");
        });
        setMap(m);
      });
  }, []);

  return {
    map,
    nameOf: (id: string | null | undefined) =>
      id ? (map.get(id) ?? null) : null,
  };
}
