"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Save, Trash2, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { DEFAULT_CONFIG, mergeConfig, type FormConfig, type Bi } from "../../../register/form-config";

export default function FormSettingsPage() {
  const supabase = createClient();
  const [cfg, setCfg] = useState<FormConfig | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.from("registration_form_config").select("config").eq("id", 1).maybeSingle()
      .then(({ data }) => setCfg(mergeConfig((data?.config as Partial<FormConfig>) ?? null)));
  }, [supabase]);

  function setBi(field: keyof FormConfig, lang: keyof Bi, value: string) {
    setCfg((p) => (p ? { ...p, [field]: { ...(p[field] as Bi), [lang]: value } } : p));
  }
  function setCond(idx: number, lang: keyof Bi, value: string) {
    setCfg((p) => p ? { ...p, conditions: p.conditions.map((c, i) => (i === idx ? { ...c, [lang]: value } : c)) } : p);
  }
  function addCond() {
    setCfg((p) => p ? { ...p, conditions: [...p.conditions, { key: "", zh: "", en: "" }] } : p);
  }
  function removeCond(idx: number) {
    setCfg((p) => p ? { ...p, conditions: p.conditions.filter((_, i) => i !== idx) } : p);
  }

  async function save() {
    if (!cfg) return;
    setSaving(true);
    // 新增的選項 key 空 → 用 zh 當 key (送出值);既有的保留原 key
    const conditions = cfg.conditions
      .filter((c) => c.zh.trim() || c.en.trim())
      .map((c) => ({ ...c, key: c.key.trim() || c.zh.trim() }));
    const { error } = await supabase.from("registration_form_config")
      .upsert({ id: 1, config: { ...cfg, conditions }, updated_at: new Date().toISOString() });
    if (error) {
      toast.error(error.message.includes("registration_form_config") ? "找不到設定表,請先跑 migration" : error.message);
      setSaving(false);
      return;
    }
    toast.success("已儲存,公開表單即時套用");
    setSaving(false);
  }

  if (!cfg) return <div className="text-sm text-muted-foreground">載入中…</div>;

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/registrations" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> 線上報名
          </Link>
          <h1 className="text-2xl font-bold">編輯報名表</h1>
        </div>
        <Button onClick={save} disabled={saving}>
          <Save className="mr-1.5 h-4 w-4" /> {saving ? "儲存中…" : "儲存"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">改完按儲存,公開表單 /register 即時套用(客人重整就看到)。每格左中文、右英文。</p>

      <BiField label="標題" field="title" cfg={cfg} setBi={setBi} />
      <BiField label="副標 / 說明" field="subtitle" cfg={cfg} setBi={setBi} textarea />
      <BiField label="風險告知(放最前面)" field="riskDisclosure" cfg={cfg} setBi={setBi} textarea />
      <BiField label="最後聲明文字" field="declaration" cfg={cfg} setBi={setBi} textarea />
      <BiField label="健康同意書提示 — 標題" field="consentTitle" cfg={cfg} setBi={setBi} />
      <BiField label="健康同意書提示 — 說明" field="consentDesc" cfg={cfg} setBi={setBi} textarea />

      {/* 健康狀況選項 */}
      <div className="space-y-2 rounded-lg border p-3">
        <div className="text-sm font-semibold">健康狀況選項(可勾選的病史清單)</div>
        {cfg.conditions.map((c, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input className="flex-1" placeholder="中文" value={c.zh} onChange={(e) => setCond(i, "zh", e.target.value)} />
            <Input className="flex-1" placeholder="English" value={c.en} onChange={(e) => setCond(i, "en", e.target.value)} />
            <button type="button" onClick={() => removeCond(i)} className="rounded p-1.5 text-red-400 hover:bg-red-50 hover:text-red-600">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button type="button" onClick={addCond} className="flex items-center gap-1 text-xs text-[#0e7490] hover:underline">
          <Plus className="h-3.5 w-3.5" /> 新增選項
        </button>
      </div>
    </div>
  );
}

function BiField({ label, field, cfg, setBi, textarea }: {
  label: string; field: keyof FormConfig; cfg: FormConfig;
  setBi: (f: keyof FormConfig, l: keyof Bi, v: string) => void; textarea?: boolean;
}) {
  const v = cfg[field] as Bi;
  const cls = "w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus:border-[#74a2b4]";
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-semibold">{label}</Label>
      <div className="grid gap-2 sm:grid-cols-2">
        {(["zh", "en"] as (keyof Bi)[]).map((l) => (
          textarea
            ? <textarea key={l} className={cls} rows={2} placeholder={l === "zh" ? "中文" : "English"} value={v[l]} onChange={(e) => setBi(field, l, e.target.value)} />
            : <input key={l} className={cls} placeholder={l === "zh" ? "中文" : "English"} value={v[l]} onChange={(e) => setBi(field, l, e.target.value)} />
        ))}
      </div>
    </div>
  );
}
