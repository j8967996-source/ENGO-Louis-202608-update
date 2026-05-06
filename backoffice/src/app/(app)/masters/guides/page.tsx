"use client";

import { useEffect, useState } from "react";
import { CrudPage } from "@/components/crud-page";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRole } from "@/components/role-provider";
import { can } from "@/lib/permissions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface Guide {
  id: string;
  name: string;
  role: string;
  calendar_color: string;
  phone: string | null;
  active: boolean;
  user_id: string | null;
}

interface BackofficeUser {
  id: string;
  username: string;
  displayName: string;
}

const COLORS = [
  { label: "Steel Blue",  value: "#6a9cac" },
  { label: "Sage Green",  value: "#7aaa7a" },
  { label: "Dusty Rose",  value: "#d4848c" },
  { label: "Gold",        value: "#D4AF37" },
  { label: "Lavender",    value: "#9888cc" },
  { label: "Peach",       value: "#d4946c" },
  { label: "Sky Blue",    value: "#6aaed4" },
  { label: "Mint",        value: "#6ab8a8" },
  { label: "Mauve",       value: "#c47898" },
];

export default function GuidesPage() {
  const role = useRole();
  const canWrite = can(role, "master.guides.write");
  const canDelete = can(role, "master.guides.delete");
  const [users, setUsers] = useState<BackofficeUser[]>([]);
  useEffect(() => {
    fetch("/api/users/list")
      .then((r) => r.json())
      .then((d) => setUsers(d.users || []))
      .catch(() => setUsers([]));
  }, []);

  return (
    <CrudPage<Guide>
      title="Guides"
      table="guides"
      canCreate={canWrite}
      canEdit={canWrite}
      canDelete={canDelete}
      columns={[
        { key: "name", label: "Name" },
        {
          key: "role",
          label: "Role",
          render: (r) => (r.role === "guide" ? "Guide" : "Helper"),
        },
        {
          key: "calendar_color",
          label: "Color",
          render: (r) => (
            <span className="flex items-center gap-2">
              <span
                className="inline-block h-4 w-4 rounded-full border"
                style={{ backgroundColor: r.calendar_color }}
              />
              {r.calendar_color}
            </span>
          ),
        },
        { key: "phone", label: "Phone" },
        {
          key: "user_id",
          label: "Login",
          render: (r) => {
            if (!r.user_id) return <span className="text-xs text-amber-600">未綁定</span>;
            const u = users.find((x) => x.id === r.user_id);
            return <span className="text-xs">{u?.displayName || r.user_id.slice(0, 8)}</span>;
          },
        },
      ]}
      defaultValues={{ role: "guide", calendar_color: "#a8c4cc", active: true, user_id: null }}
      orderBy={{ column: "name", ascending: true }}
      searchFields={["name", "phone"]}
      searchPlaceholder="Search name / phone..."
      renderForm={(data, onChange) => (
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>Name</Label>
            <Input
              value={data.name || ""}
              onChange={(e) => onChange("name", e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Role</Label>
            <Select
              value={data.role || "guide"}
              onValueChange={(v) => onChange("role", v)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="guide">Guide</SelectItem>
                <SelectItem value="helper">Helper</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Calendar Color</Label>
            <div className="flex flex-wrap gap-2">
              {COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className={`h-8 w-8 rounded-full border-2 ${
                    data.calendar_color === c.value
                      ? "border-foreground"
                      : "border-transparent"
                  }`}
                  style={{ backgroundColor: c.value }}
                  onClick={() => onChange("calendar_color", c.value)}
                  title={c.label}
                />
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Label>Phone</Label>
            <Input
              value={data.phone || ""}
              onChange={(e) => onChange("phone", e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>登入帳號 (用來收通知)</Label>
            <Select
              value={data.user_id || "__none__"}
              onValueChange={(v) => onChange("user_id", v === "__none__" ? null : v)}
            >
              <SelectTrigger>
                <SelectValue placeholder="(不綁定)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">(不綁定 — 不會收通知)</SelectItem>
                {users.map((u) => (
                  <SelectItem key={u.id} value={u.id}>{u.displayName} ({u.username})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[10px] text-muted-foreground">
              綁定後, 此導遊登入會收到「明天起團」「提早飛機」等通知
            </p>
          </div>
        </div>
      )}
    />
  );
}
