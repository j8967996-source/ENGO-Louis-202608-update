"use client";

import { useEffect, useState, useCallback } from "react";
import { Trash2, Pencil, Zap, FlaskConical, Save } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface AIModel {
  id: string;
  name: string;
  provider: string;
  model_id: string;
  api_key: string;
  base_url: string | null;
  max_tokens: number;
  weight: number;
  active: boolean;
}

interface AIConfig {
  id: string;
  rotation_strategy: string;
  last_model_index: number;
  line_channel_access_token: string;
  line_channel_secret: string;
}

const PROVIDERS = [
  { value: "anthropic", label: "Anthropic (Claude)", defaultUrl: "https://api.anthropic.com" },
  { value: "deepseek", label: "DeepSeek", defaultUrl: "https://api.deepseek.com" },
  { value: "openai", label: "OpenAI", defaultUrl: "https://api.openai.com/v1" },
  { value: "gemini", label: "Google (Gemini)", defaultUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { value: "custom", label: "Custom (OpenAI Compatible)", defaultUrl: "" },
];

const STRATEGIES = [
  { value: "primary_fallback", label: "Primary + Fallback", desc: "用權重最高的，失敗才換下一個" },
  { value: "round_robin", label: "Round Robin", desc: "輪流使用每個模型" },
  { value: "random", label: "Random", desc: "隨機挑選（按權重機率）" },
  { value: "weighted", label: "Weighted", desc: "按權重比例分配流量" },
];

export default function AIModelsPage() {
  const supabase = createClient();
  const [models, setModels] = useState<AIModel[]>([]);
  const [config, setConfig] = useState<AIConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<AIModel> | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AIModel | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [lineToken, setLineToken] = useState("");
  const [lineSecret, setLineSecret] = useState("");
  const [savingLine, setSavingLine] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [modelsRes, configRes] = await Promise.all([
      supabase.from("ai_models").select("*").order("weight", { ascending: false }).order("name", { ascending: true }),
      supabase.from("ai_config").select("*").limit(1).single(),
    ]);
    setModels((modelsRes.data as AIModel[]) || []);
    if (configRes.data) {
      const cfg = configRes.data as AIConfig;
      setConfig(cfg);
      setLineToken(cfg.line_channel_access_token || "");
      setLineSecret(cfg.line_channel_secret || "");
    }
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  function openNew() {
    setEditing({
      name: "",
      provider: "deepseek",
      model_id: "deepseek-chat",
      api_key: "",
      base_url: "https://api.deepseek.com",
      max_tokens: 500,
      weight: 1,
      active: true,
    });
    setDialogOpen(true);
  }

  function openEdit(row: AIModel) {
    setEditing({ ...row });
    setDialogOpen(true);
  }

  function handleChange(field: string, value: any) {
    setEditing((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [field]: value };
      // Auto-fill base_url when switching provider
      if (field === "provider") {
        const p = PROVIDERS.find((p) => p.value === value);
        if (p) next.base_url = p.defaultUrl;
      }
      return next;
    });
  }

  async function handleSave() {
    if (!editing) return;
    setSaving(true);

    const { id, ...payload } = editing as any;
    let error;
    if (id) {
      ({ error } = await supabase.from("ai_models").update({ ...payload, updated_at: new Date().toISOString() }).eq("id", id));
    } else {
      ({ error } = await supabase.from("ai_models").insert(payload));
    }

    if (error) {
      toast.error(error.message);
    } else {
      toast.success(id ? "Updated" : "Created");
      setDialogOpen(false);
      setEditing(null);
      fetchData();
    }
    setSaving(false);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from("ai_models").delete().eq("id", deleteTarget.id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Deleted");
      setDeleteTarget(null);
      fetchData();
    }
    setDeleting(false);
  }

  async function handleToggleActive(row: AIModel) {
    const { error } = await supabase
      .from("ai_models")
      .update({ active: !row.active, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (error) {
      toast.error(error.message);
    } else {
      fetchData();
    }
  }

  async function handleStrategyChange(strategy: string) {
    if (!config) return;
    const { error } = await supabase
      .from("ai_config")
      .update({ rotation_strategy: strategy, updated_at: new Date().toISOString() })
      .eq("id", config.id);
    if (error) {
      toast.error(error.message);
    } else {
      setConfig({ ...config, rotation_strategy: strategy });
      toast.success("Strategy updated");
    }
  }

  async function handleSaveLine() {
    if (!config) return;
    setSavingLine(true);
    const { error } = await supabase
      .from("ai_config")
      .update({
        line_channel_access_token: lineToken,
        line_channel_secret: lineSecret,
        updated_at: new Date().toISOString(),
      })
      .eq("id", config.id);
    if (error) {
      toast.error(error.message);
    } else {
      setConfig({ ...config, line_channel_access_token: lineToken, line_channel_secret: lineSecret });
      toast.success("LINE settings saved");
    }
    setSavingLine(false);
  }

  const lineChanged = config
    ? lineToken !== (config.line_channel_access_token || "") || lineSecret !== (config.line_channel_secret || "")
    : false;

  async function handleTestModel(model: AIModel) {
    setTesting(model.id);
    try {
      const testMessage = "請用一句話介紹你自己";

      if (model.provider === "anthropic") {
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": model.api_key,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true",
          },
          body: JSON.stringify({
            model: model.model_id,
            max_tokens: 100,
            messages: [{ role: "user", content: testMessage }],
          }),
        });
        const data = await res.json();
        if (data.error) {
          toast.error(`Test failed: ${data.error.message}`);
        } else {
          toast.success(`✅ ${model.name}: ${data.content[0].text.slice(0, 100)}`);
        }
      } else if (model.provider === "gemini") {
        // Gemini's OpenAI-compatible endpoint blocks browser-origin requests,
        // so route through a server-side proxy.
        const res = await fetch("/api/ai-models/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            base_url: model.base_url,
            api_key: model.api_key,
            model_id: model.model_id,
            message: testMessage,
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) {
          toast.error(`Test failed: ${data.error || "Unknown error"}`);
        } else {
          toast.success(`✅ ${model.name}: ${data.reply.slice(0, 100)}`);
        }
      } else {
        // OpenAI-compatible (DeepSeek, OpenAI, custom)
        const baseUrl = model.base_url || "https://api.openai.com/v1";
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${model.api_key}`,
          },
          body: JSON.stringify({
            model: model.model_id,
            max_tokens: 100,
            messages: [{ role: "user", content: testMessage }],
          }),
        });
        const data = await res.json();
        if (data.error) {
          toast.error(`Test failed: ${data.error?.message || JSON.stringify(data.error)}`);
        } else {
          toast.success(`✅ ${model.name}: ${data.choices[0].message.content.slice(0, 100)}`);
        }
      }
    } catch (err: any) {
      toast.error(`Test failed: ${err.message}`);
    }
    setTesting(null);
  }

  const providerLabel = (p: string) => PROVIDERS.find((x) => x.value === p)?.label || p;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-[#111827]">AI Models</h1>
        <button
          onClick={openNew}
          className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
        >
          + Add Model
        </button>
      </div>

      {/* Rotation Strategy Card */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-4 shadow-sm shadow-black/[0.03]">
        <div className="flex items-center gap-4">
          <div className="flex-1">
            <Label className="text-sm font-medium text-[#111827]">Rotation Strategy</Label>
            <p className="mt-0.5 text-xs text-[#6b7280]">
              {STRATEGIES.find((s) => s.value === config?.rotation_strategy)?.desc || ""}
            </p>
          </div>
          <Select
            value={config?.rotation_strategy || "primary_fallback"}
            onValueChange={(v) => v && handleStrategyChange(v)}
          >
            <SelectTrigger className="w-[220px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STRATEGIES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* LINE Bot Settings Card */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-4 shadow-sm shadow-black/[0.03]">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">LINE Bot Settings</h2>
            <p className="text-xs text-[#6b7280]">LINE Messaging API credentials（從 LINE Developers Console 取得）</p>
          </div>
          <Button
            onClick={handleSaveLine}
            disabled={savingLine || !lineChanged}
            size="sm"
            className="gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            {savingLine ? "Saving..." : "Save"}
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Channel Access Token</Label>
            <Input
              type="password"
              placeholder="Enter LINE Channel Access Token..."
              value={lineToken}
              onChange={(e) => setLineToken(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Channel Secret</Label>
            <Input
              type="password"
              placeholder="Enter LINE Channel Secret..."
              value={lineSecret}
              onChange={(e) => setLineSecret(e.target.value)}
            />
          </div>
        </div>
        {lineChanged && (
          <p className="mt-2 text-xs text-amber-600">Unsaved changes</p>
        )}
      </div>

      {/* Models Table */}
      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>Model</TableHead>
              <TableHead>Max Tokens</TableHead>
              <TableHead>Weight</TableHead>
              <TableHead className="w-[100px]">Status</TableHead>
              <TableHead className="w-[140px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  Loading...
                </TableCell>
              </TableRow>
            ) : models.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  No models configured. Add your first AI model to get started.
                </TableCell>
              </TableRow>
            ) : (
              models.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-medium">{m.name}</TableCell>
                  <TableCell>{providerLabel(m.provider)}</TableCell>
                  <TableCell>
                    <code className="rounded bg-[#f3f4f6] px-1.5 py-0.5 text-xs">{m.model_id}</code>
                  </TableCell>
                  <TableCell>{m.max_tokens}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1">
                      <Zap className="h-3 w-3 text-amber-500" />
                      {m.weight}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={m.active ? "default" : "secondary"}
                      className="cursor-pointer"
                      onClick={() => handleToggleActive(m)}
                    >
                      {m.active ? "Active" : "Inactive"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleTestModel(m)}
                        disabled={testing === m.id}
                        title="Test connection"
                      >
                        <FlaskConical className={`h-3.5 w-3.5 ${testing === m.id ? "animate-pulse" : ""}`} />
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openEdit(m)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-400 hover:text-red-600 hover:bg-red-50"
                        onClick={() => setDeleteTarget(m)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Edit/Create Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {(editing as any)?.id ? "Edit Model" : "New Model"}
            </DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label>Name</Label>
                <Input
                  placeholder="e.g. DeepSeek Chat"
                  value={editing.name || ""}
                  onChange={(e) => handleChange("name", e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Provider</Label>
                  <Select
                    value={editing.provider || "deepseek"}
                    onValueChange={(v) => handleChange("provider", v)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROVIDERS.map((p) => (
                        <SelectItem key={p.value} value={p.value}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Model ID</Label>
                  <Input
                    placeholder="e.g. deepseek-chat"
                    value={editing.model_id || ""}
                    onChange={(e) => handleChange("model_id", e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>API Key</Label>
                <Input
                  type="password"
                  placeholder="sk-..."
                  value={editing.api_key || ""}
                  onChange={(e) => handleChange("api_key", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Base URL</Label>
                <Input
                  placeholder="https://api.deepseek.com"
                  value={editing.base_url || ""}
                  onChange={(e) => handleChange("base_url", e.target.value)}
                />
                <p className="text-xs text-[#9ca3af]">Anthropic 用預設即可，DeepSeek/Gemini/Custom 需填入</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Max Tokens</Label>
                  <Input
                    type="number"
                    value={editing.max_tokens || 500}
                    onChange={(e) => handleChange("max_tokens", parseInt(e.target.value) || 500)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Weight</Label>
                  <Input
                    type="number"
                    min={1}
                    value={editing.weight || 1}
                    onChange={(e) => handleChange("weight", parseInt(e.target.value) || 1)}
                  />
                  <p className="text-xs text-[#9ca3af]">越高 = 越優先 / 越常被選到</p>
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Model?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will remove &quot;{deleteTarget?.name}&quot; from the rotation. This action cannot be undone.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
