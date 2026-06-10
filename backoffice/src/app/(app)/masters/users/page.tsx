"use client";

import { useEffect, useState } from "react";
import { CrudPage } from "@/components/crud-page";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Anchor, Trash2, Wifi } from "lucide-react";
import { ROLES, ROLE_LABELS, can } from "@/lib/permissions";
import { useRole } from "@/components/role-provider";

interface BackofficeUser {
  id: string;
  username: string;
  display_name: string;
  role: string;
  active: boolean;
  htt_email: string | null;
}

// 全部 outline 風格（白底 + 色邊框 + 色字），同 pattern 不同色相區分角色
const ROLE_BADGE_CLASS: Record<string, string> = {
  admin:            "bg-white text-slate-800 border-slate-700",              // 深邊框 = 權限最高
  tour_guide:       "bg-white text-teal-700 border-teal-400",                // 淡 teal
  customer_service: "bg-white text-sky-700 border-sky-400",                  // sky 藍
  accountant:       "bg-white text-indigo-700 border-indigo-400",            // indigo
  viewer:           "bg-white text-slate-500 border-slate-300",              // 中性灰（弱化）
};

export default function UsersPage() {
  const supabase = createClient();
  const role = useRole();
  const canWrite = can(role, "master.users.write");
  const [me, setMe] = useState<{ id: string; role: string } | null>(null);
  const [httDialog, setHttDialog] = useState<BackofficeUser | null>(null);
  const [refreshKey, setRefreshKey] = useState(0); // 設完 HTT 帳號後讓 CrudPage 重抓

  // 抓當前登入者的 backoffice_users row, 用來判斷他能不能改別人的 HTT 帳號
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from("backoffice_users")
        .select("id, role")
        .eq("auth_user_id", user.id)
        .single();
      if (data) setMe({ id: data.id, role: data.role });
    })();
  }, []);

  const canModifyHtt = (rowId: string) => !!me && (me.role === "admin" || me.id === rowId);

  return (
    <>
      <CrudPage<BackofficeUser>
        key={refreshKey}
        title="Backoffice Users"
        table="backoffice_users"
        select="id,username,display_name,role,active,htt_email"
        canCreate={canWrite}
        canEdit={canWrite}
        canDelete={canWrite}
        columns={[
          { key: "username", label: "Username (Acumatica)" },
          { key: "display_name", label: "Display Name" },
          {
            key: "role",
            label: "Role",
            render: (r) => (
              <Badge className={ROLE_BADGE_CLASS[r.role] ?? "bg-slate-100 text-slate-700 border-slate-200"}>
                {ROLE_LABELS[r.role as keyof typeof ROLE_LABELS] ?? r.role}
              </Badge>
            ),
          },
          {
            key: "htt",
            label: "HTT Account",
            render: (r) => (
              <div className="flex items-center gap-2">
                {canModifyHtt(r.id) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setHttDialog(r)}
                  >
                    <Anchor className="mr-1 h-3 w-3" />
                    {r.htt_email ? "Edit" : "Setup"}
                  </Button>
                )}
                {r.htt_email && (
                  <Badge className="border border-emerald-200 bg-emerald-50 text-emerald-700 font-normal">{r.htt_email}</Badge>
                )}
              </div>
            ),
          },
        ]}
        defaultValues={{ role: "customer_service", active: true }}
        orderBy={{ column: "username", ascending: true }}
        searchFields={["username", "display_name", "htt_email"]}
        searchPlaceholder="Search username / name / email..."
        renderForm={(data, onChange) => (
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Username (must match Acumatica login)</Label>
              <Input
                value={data.username || ""}
                onChange={(e) => onChange("username", e.target.value)}
                placeholder="e.g. john.doe"
              />
            </div>
            <div className="space-y-2">
              <Label>Display Name</Label>
              <Input
                value={data.display_name || ""}
                onChange={(e) => onChange("display_name", e.target.value)}
                placeholder="e.g. John Doe"
              />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select
                value={data.role || "customer_service"}
                onValueChange={(v) => onChange("role", v ?? "customer_service")}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-[#9ca3af]">
                改完角色後該使用者要重新登入才會生效。
              </p>
            </div>
            <p className="text-xs text-[#9ca3af]">
              HTT 出海帳號在這裡建立完使用者後, 從表格右側的「設定」按鈕填入。
            </p>
          </div>
        )}
      />

      {httDialog && (
        <HttCredentialsDialog
          user={httDialog}
          onClose={() => setHttDialog(null)}
          onSaved={() => {
            setHttDialog(null);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}
    </>
  );
}

function HttCredentialsDialog({
  user,
  onClose,
  onSaved,
}: {
  user: BackofficeUser;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [email, setEmail] = useState(user.htt_email ?? "");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  async function handleSave() {
    // email 跟 password 至少給一個 (允許只更新其中一個)
    if (!email && !password) {
      toast.error("Email 或密碼至少要填一個");
      return;
    }
    setSaving(true);
    const body: { htt_email?: string; htt_password?: string } = {};
    if (email !== (user.htt_email ?? "")) body.htt_email = email;
    if (password) body.htt_password = password;

    const res = await fetch(`/api/htt/user-credentials/${user.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(result.error || "儲存失敗");
      return;
    }
    toast.success("HTT 帳號已更新");
    onSaved();
  }

  async function handleTest() {
    // 先存才能測, 因為測連線是讀 DB 那組帳密
    setTesting(true);
    const res = await fetch(`/api/htt/test-connection/${user.id}`, { method: "POST" });
    setTesting(false);
    const result = await res.json().catch(() => ({}));
    if (!res.ok || !result.success) {
      toast.error(result.error || "測試失敗");
      return;
    }
    toast.success(`連線成功! Token 有效到 ${new Date(result.expires_at).toLocaleTimeString("zh-TW")}`);
  }

  async function handleRemove() {
    if (!confirm(`確定要清除 ${user.display_name} 的 HTT 帳號?`)) return;
    setSaving(true);
    const res = await fetch(`/api/htt/user-credentials/${user.id}`, { method: "DELETE" });
    setSaving(false);
    if (!res.ok) {
      const result = await res.json().catch(() => ({}));
      toast.error(result.error || "清除失敗");
      return;
    }
    toast.success("HTT 帳號已清除");
    onSaved();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>HTT 出海帳號 — {user.display_name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>HTT Email</Label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@hhgroup.ph"
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label>HTT 密碼</Label>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={user.htt_email ? "(留空則不變更密碼)" : "輸入 HTT 密碼"}
              autoComplete="new-password"
            />
            <p className="text-xs text-[#9ca3af]">
              密碼會以 AES-256 加密存資料庫, 不會以明文儲存。
            </p>
          </div>
        </div>
        <DialogFooter className="flex items-center justify-between sm:justify-between">
          <div className="flex gap-2">
            {user.htt_email ? (
              <Button
                variant="outline"
                onClick={handleRemove}
                disabled={saving || testing}
                className="text-red-600 hover:bg-red-50"
              >
                <Trash2 className="mr-1 h-4 w-4" />
                清除
              </Button>
            ) : null}
            {user.htt_email && (
              <Button
                variant="outline"
                onClick={handleTest}
                disabled={saving || testing}
              >
                <Wifi className="mr-1 h-4 w-4" />
                {testing ? "測試中…" : "測試連線"}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={saving || testing}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving || testing}>
              {saving ? "儲存中…" : "儲存"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
