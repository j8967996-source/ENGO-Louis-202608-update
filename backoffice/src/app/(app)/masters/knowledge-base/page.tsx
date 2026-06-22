"use client";

import { useEffect, useState, useCallback, Fragment } from "react";
import { Trash2, Pencil, Save, GripVertical, Check, X as XIcon, Sparkles } from "lucide-react";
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

interface KBSettings {
  id: string;
  system_prompt: string;
  instructions_pre: string;
  instructions_post: string;
}

type Stage = "pre" | "post" | "both";

interface KBArticle {
  id: string;
  category: string;
  question: string;
  answer: string;
  keywords: string[];
  images: string[];
  sort_order: number;
  active: boolean;
  stage: Stage;
}

interface KBCandidate {
  id: string;
  raw_question: string;
  context: string | null;
  trigger_type: "low_confidence" | "human_handoff";
  line_user_id: string | null;
  status: "pending" | "approved" | "dismissed";
  created_at: string;
}

// 公司不開放期間（休息日 / 颱風 / 大型整修等）
// AI 客服查詢時會 short-circuit，命中就回「休息中」
interface BlackoutPeriod {
  id: string;
  start_date: string;
  end_date: string;
  reason: string;
  active: boolean;
}

const CATEGORIES = [
  { value: "行程", label: "行程" },
  { value: "交通", label: "交通" },
  { value: "簽證", label: "簽證" },
  { value: "費用", label: "費用" },
  { value: "天氣", label: "天氣" },
  { value: "報名", label: "報名" },
  { value: "當地生活", label: "當地生活" },
  { value: "general", label: "一般" },
];

// 報名前 / 報名後 階段。AI 依客人有沒有成立的訂單，帶對應 stage（+ both）的 FAQ
const STAGES: { value: Stage; label: string; hint: string }[] = [
  { value: "both", label: "兩階段都看", hint: "報名前後都會帶（預設）" },
  { value: "pre", label: "只報名前", hint: "只給還沒成立訂單的客人" },
  { value: "post", label: "只報名後", hint: "只給已付訂金/已完成的客人" },
];

const STAGE_BADGE: Record<Stage, { label: string; className: string }> = {
  both: { label: "兩階段", className: "border-[#e5e7eb] bg-[#f9fafb] text-[#6b7280]" },
  pre: { label: "報名前", className: "border-blue-200 bg-blue-50 text-blue-700" },
  post: { label: "報名後", className: "border-green-200 bg-green-50 text-green-700" },
};

export default function KnowledgeBasePage() {
  const supabase = createClient();

  // --- System Prompt ---
  const [settings, setSettings] = useState<KBSettings | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const [savingPrompt, setSavingPrompt] = useState(false);

  // --- 階段指引（報名前 / 報名後）---
  const [instrPreDraft, setInstrPreDraft] = useState("");
  const [instrPostDraft, setInstrPostDraft] = useState("");
  const [savingInstr, setSavingInstr] = useState(false);

  // --- Bot Keywords ---
  const [aiConfigId, setAiConfigId] = useState<string | null>(null);
  const [humanKwDraft, setHumanKwDraft] = useState("");
  const [aiResumeKwDraft, setAiResumeKwDraft] = useState("");
  const [skipKwDraft, setSkipKwDraft] = useState("");
  const [humanKwOriginal, setHumanKwOriginal] = useState("");
  const [aiResumeKwOriginal, setAiResumeKwOriginal] = useState("");
  const [skipKwOriginal, setSkipKwOriginal] = useState("");
  const [savingKeywords, setSavingKeywords] = useState(false);
  const [notifyGroupId, setNotifyGroupId] = useState<string | null>(null);

  // --- Articles ---
  const [articles, setArticles] = useState<KBArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<KBArticle> | null>(null);
  const [keywordsInput, setKeywordsInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KBArticle | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [filterCategory, setFilterCategory] = useState("all");

  // --- FAQ Candidates (AI 答不出來 / 客人轉真人時自動收集的候選）---
  const [candidates, setCandidates] = useState<KBCandidate[]>([]);
  const [expandedCandidateId, setExpandedCandidateId] = useState<string | null>(null);
  // 紀錄正在審核哪一筆候選 → 在 dialog 儲存成功後一併把該 candidate 標記為 approved
  const [approvingCandidateId, setApprovingCandidateId] = useState<string | null>(null);

  // --- FAQ 圖片上傳 ---
  const [uploadingImage, setUploadingImage] = useState(false);

  // --- 公司不開放期間 ---
  const [blackouts, setBlackouts] = useState<BlackoutPeriod[]>([]);
  const [editingBlackout, setEditingBlackout] = useState<Partial<BlackoutPeriod> | null>(null);
  const [blackoutDialogOpen, setBlackoutDialogOpen] = useState(false);
  const [savingBlackout, setSavingBlackout] = useState(false);

  function openNewBlackout() {
    setEditingBlackout({ start_date: "", end_date: "", reason: "", active: true });
    setBlackoutDialogOpen(true);
  }

  function openEditBlackout(b: BlackoutPeriod) {
    setEditingBlackout({ ...b });
    setBlackoutDialogOpen(true);
  }

  async function handleSaveBlackout() {
    if (!editingBlackout?.start_date || !editingBlackout?.end_date || !editingBlackout?.reason) {
      toast.error("請填寫起訖日期跟原因");
      return;
    }
    if (editingBlackout.end_date < editingBlackout.start_date) {
      toast.error("結束日不能比起始日早");
      return;
    }
    setSavingBlackout(true);
    const { id, ...rest } = editingBlackout as BlackoutPeriod;
    const error = id
      ? (await supabase.from("system_blackout_periods").update(rest).eq("id", id)).error
      : (await supabase.from("system_blackout_periods").insert(rest)).error;
    if (error) toast.error(error.message);
    else {
      toast.success(id ? "已更新" : "已新增");
      setBlackoutDialogOpen(false);
      setEditingBlackout(null);
      fetchData();
    }
    setSavingBlackout(false);
  }

  async function handleDeleteBlackout(b: BlackoutPeriod) {
    if (!confirm(`確定刪除 ${b.start_date}~${b.end_date}（${b.reason}）？`)) return;
    const { error } = await supabase.from("system_blackout_periods").delete().eq("id", b.id);
    if (error) toast.error(error.message);
    else { toast.success("已刪除"); fetchData(); }
  }

  async function handleToggleBlackoutActive(b: BlackoutPeriod) {
    const { error } = await supabase
      .from("system_blackout_periods")
      .update({ active: !b.active })
      .eq("id", b.id);
    if (error) toast.error(error.message);
    else fetchData();
  }

  // --- AI 建議 keywords ---
  const [suggestingKeywords, setSuggestingKeywords] = useState(false);

  // --- Prompt Preview ---
  const [previewDialogOpen, setPreviewDialogOpen] = useState(false);
  const [previewTestMessage, setPreviewTestMessage] = useState("");
  const [previewStage, setPreviewStage] = useState<"pre" | "post">("pre");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSections, setPreviewSections] = useState<{ title: string; source: string; content: string }[]>([]);
  const [previewStats, setPreviewStats] = useState<{ totalChars: number; filteredArticles: number; totalArticles: number } | null>(null);

  async function handlePreviewPrompt() {
    setPreviewLoading(true);
    try {
      const res = await fetch("/api/kb/preview-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userMessage: previewTestMessage, stage: previewStage }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Preview 失敗");
      setPreviewSections(data.sections);
      setPreviewStats(data.stats);
    } catch (err: any) {
      toast.error(err?.message || "Preview 失敗");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleSuggestKeywords() {
    if (!editing?.question || !editing?.answer) {
      toast.error("請先填寫 Question 跟 Answer");
      return;
    }
    setSuggestingKeywords(true);
    try {
      const res = await fetch("/api/kb/suggest-keywords", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: editing.question,
          answer: editing.answer,
          category: editing.category,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "AI 失敗");
      // 合併現有 keywords + AI 建議的，去重
      const existing = keywordsInput.split(",").map((k) => k.trim()).filter(Boolean);
      const merged = Array.from(new Set([...existing, ...data.keywords]));
      setKeywordsInput(merged.join(", "));
      toast.success(`AI 建議了 ${data.keywords.length} 個 keywords`);
    } catch (err: any) {
      toast.error(err?.message || "AI 建議失敗");
    } finally {
      setSuggestingKeywords(false);
    }
  }

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [settingsRes, articlesRes, aiConfigRes, candidatesRes, blackoutsRes] = await Promise.all([
      supabase.from("kb_settings").select("*").limit(1).single(),
      supabase.from("kb_articles").select("*").order("sort_order", { ascending: true }),
      supabase.from("ai_config").select("id, human_keywords, ai_resume_keywords, skip_exact_keywords, notify_group_id").limit(1).single(),
      supabase
        .from("kb_candidates")
        .select("*")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("system_blackout_periods")
        .select("id, start_date, end_date, reason, active")
        .order("start_date", { ascending: true }),
    ]);
    if (settingsRes.data) {
      const s = settingsRes.data as KBSettings;
      setSettings(s);
      setPromptDraft(s.system_prompt);
      setInstrPreDraft(s.instructions_pre || "");
      setInstrPostDraft(s.instructions_post || "");
    }
    if (aiConfigRes.data) {
      setAiConfigId(aiConfigRes.data.id);
      setNotifyGroupId(aiConfigRes.data.notify_group_id || null);
      const hk = (aiConfigRes.data.human_keywords || []).join(", ");
      const ak = (aiConfigRes.data.ai_resume_keywords || []).join(", ");
      const sk = (aiConfigRes.data.skip_exact_keywords || []).join(", ");
      setHumanKwDraft(hk);
      setHumanKwOriginal(hk);
      setAiResumeKwDraft(ak);
      setAiResumeKwOriginal(ak);
      setSkipKwDraft(sk);
      setSkipKwOriginal(sk);
    }
    setArticles((articlesRes.data as KBArticle[]) || []);
    setCandidates((candidatesRes.data as KBCandidate[]) || []);
    setBlackouts((blackoutsRes.data as BlackoutPeriod[]) || []);
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // --- System Prompt handlers ---
  async function handleSavePrompt() {
    if (!settings) return;
    setSavingPrompt(true);
    const { error } = await supabase
      .from("kb_settings")
      .update({ system_prompt: promptDraft, updated_at: new Date().toISOString() })
      .eq("id", settings.id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("System prompt saved");
      setSettings({ ...settings, system_prompt: promptDraft });
    }
    setSavingPrompt(false);
  }

  const promptChanged = settings ? promptDraft !== settings.system_prompt : false;
  const keywordsChanged = humanKwDraft !== humanKwOriginal || aiResumeKwDraft !== aiResumeKwOriginal || skipKwDraft !== skipKwOriginal;
  const instrChanged = settings
    ? instrPreDraft !== (settings.instructions_pre || "") || instrPostDraft !== (settings.instructions_post || "")
    : false;

  async function handleSaveInstructions() {
    if (!settings) return;
    setSavingInstr(true);
    const { error } = await supabase
      .from("kb_settings")
      .update({
        instructions_pre: instrPreDraft,
        instructions_post: instrPostDraft,
        updated_at: new Date().toISOString(),
      })
      .eq("id", settings.id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("階段指引已儲存");
      setSettings({ ...settings, instructions_pre: instrPreDraft, instructions_post: instrPostDraft });
    }
    setSavingInstr(false);
  }

  async function handleSaveKeywords() {
    if (!aiConfigId) return;
    setSavingKeywords(true);
    const humanKeywords = humanKwDraft.split(",").map((k) => k.trim()).filter(Boolean);
    const aiResumeKeywords = aiResumeKwDraft.split(",").map((k) => k.trim()).filter(Boolean);
    const skipExactKeywords = skipKwDraft.split(",").map((k) => k.trim()).filter(Boolean);
    const { error } = await supabase
      .from("ai_config")
      .update({
        human_keywords: humanKeywords,
        ai_resume_keywords: aiResumeKeywords,
        skip_exact_keywords: skipExactKeywords,
        updated_at: new Date().toISOString(),
      })
      .eq("id", aiConfigId);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Keywords saved");
      const hk = humanKeywords.join(", ");
      const ak = aiResumeKeywords.join(", ");
      const sk = skipExactKeywords.join(", ");
      setHumanKwOriginal(hk);
      setAiResumeKwOriginal(ak);
      setSkipKwOriginal(sk);
      setHumanKwDraft(hk);
      setAiResumeKwDraft(ak);
      setSkipKwDraft(sk);
    }
    setSavingKeywords(false);
  }

  // --- Article handlers ---
  function openNewArticle() {
    setApprovingCandidateId(null);
    setEditing({
      category: "general",
      question: "",
      answer: "",
      keywords: [],
      images: [],
      sort_order: articles.length + 1,
      active: true,
      stage: "both",
    });
    setKeywordsInput("");
    setDialogOpen(true);
  }

  // 從候選打開「新增 FAQ」對話框，預填客人原話為 Question
  function openApproveCandidate(c: KBCandidate) {
    setApprovingCandidateId(c.id);
    setEditing({
      category: "general",
      question: c.raw_question,
      answer: "",
      keywords: [],
      images: [],
      sort_order: articles.length + 1,
      active: true,
      stage: "both",
    });
    setKeywordsInput("");
    setDialogOpen(true);
  }

  async function handleImageUpload(file: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("請選擇圖片檔");
      return;
    }
    // 限制 5MB，避免 LINE 圖片過大
    if (file.size > 5 * 1024 * 1024) {
      toast.error("圖片不能超過 5MB");
      return;
    }
    setUploadingImage(true);
    try {
      const ext = file.name.split(".").pop() || "jpg";
      const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from("faq-images")
        .upload(path, file, { cacheControl: "31536000", upsert: false });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from("faq-images").getPublicUrl(path);
      setEditing((prev) => (prev ? { ...prev, images: [...(prev.images || []), urlData.publicUrl] } : prev));
      toast.success("圖片已上傳");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "上傳失敗";
      toast.error(msg);
    } finally {
      setUploadingImage(false);
    }
  }

  function handleRemoveImage(url: string) {
    setEditing((prev) => (prev ? { ...prev, images: (prev.images || []).filter((u) => u !== url) } : prev));
  }

  async function handleDismissCandidate(c: KBCandidate) {
    const { error } = await supabase
      .from("kb_candidates")
      .update({ status: "dismissed", reviewed_at: new Date().toISOString() })
      .eq("id", c.id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("已駁回");
      fetchData();
    }
  }

  function openEditArticle(row: KBArticle) {
    setApprovingCandidateId(null);
    setEditing({ ...row });
    setKeywordsInput((row.keywords || []).join(", "));
    setDialogOpen(true);
  }

  function handleChange(field: string, value: any) {
    setEditing((prev) => (prev ? { ...prev, [field]: value } : prev));
  }

  async function handleSaveArticle() {
    if (!editing) return;
    setSaving(true);

    const keywords = keywordsInput
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);

    const { id, ...rest } = editing as any;
    const payload = { ...rest, keywords, updated_at: new Date().toISOString() };
    // Remove any nested objects
    delete payload.created_at;

    let error;
    if (id) {
      ({ error } = await supabase.from("kb_articles").update(payload).eq("id", id));
    } else {
      ({ error } = await supabase.from("kb_articles").insert(payload));
    }

    if (error) {
      toast.error(error.message);
    } else {
      // 若是從候選審核流程進來的，順手把候選標記為 approved
      if (approvingCandidateId) {
        await supabase
          .from("kb_candidates")
          .update({ status: "approved", reviewed_at: new Date().toISOString() })
          .eq("id", approvingCandidateId);
        setApprovingCandidateId(null);
      }
      toast.success(id ? "Updated" : "Created");
      setDialogOpen(false);
      setEditing(null);
      fetchData();
    }
    setSaving(false);
  }

  async function handleDeleteArticle() {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from("kb_articles").delete().eq("id", deleteTarget.id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Deleted");
      setDeleteTarget(null);
      fetchData();
    }
    setDeleting(false);
  }

  async function handleToggleActive(row: KBArticle) {
    const { error } = await supabase
      .from("kb_articles")
      .update({ active: !row.active, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (error) {
      toast.error(error.message);
    } else {
      fetchData();
    }
  }

  const filtered = filterCategory === "all"
    ? articles
    : articles.filter((a) => a.category === filterCategory);

  return (
    <div className="space-y-6">
      <h1 className="text-lg font-semibold text-[#111827]">Knowledge Base</h1>

      {/* ===== System Prompt Section ===== */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm shadow-black/[0.03]">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">System Prompt</h2>
            <p className="text-xs text-[#6b7280]">AI 角色設定、語氣、行為規則。此內容會作為每次對話的系統指令。</p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              onClick={() => setPreviewDialogOpen(true)}
              variant="outline"
              size="sm"
              className="gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Preview Prompt
            </Button>
            <Button
              onClick={handleSavePrompt}
              disabled={savingPrompt || !promptChanged}
              size="sm"
              className="gap-1.5"
            >
              <Save className="h-3.5 w-3.5" />
              {savingPrompt ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
        <Textarea
          value={promptDraft}
          onChange={(e) => setPromptDraft(e.target.value)}
          className="min-h-[300px] font-mono text-sm"
          placeholder="Loading..."
        />
        {promptChanged && (
          <p className="mt-2 text-xs text-amber-600">Unsaved changes</p>
        )}

        {/* 系統自動附加內容預覽 */}
        <details className="mt-4">
          <summary className="cursor-pointer text-xs font-medium text-[#74a2b4] hover:text-[#5d8a9c]">
            查看系統自動附加的內容（AI 最終收到的完整 Prompt）
          </summary>
          <div className="mt-2 rounded-lg border border-dashed border-[#e5e7eb] bg-[#f9fafb] p-4">
            <p className="mb-2 text-[10px] text-[#9ca3af]">以下內容由系統自動附加在你的 System Prompt 後面，你不需要在上面重複寫這些：</p>
            <pre className="whitespace-pre-wrap text-xs text-[#374151] font-mono leading-relaxed">{`
## ⚠️ 嚴格回答規範（最高優先級）
- 你只能根據下方「核心問答集」中的內容來回答問題。
- 如果問題的答案不在核心問答集中，你必須誠實說「這部分我不太確定呢」，然後引導客人輸入【我要真人客服】由真人為他們解答。
- 絕對禁止自行推測、補充、或編造任何知識庫中沒有提到的資訊。
- 不確定的事情寧可不說，也不要猜測回答。

## 📝 格式規範
- 這是 LINE 訊息，不支援 Markdown 語法。
- 絕對不要使用 **粗體**、*斜體*、# 標題 等 Markdown 格式。
- 要強調重點時，請用「」或【】括起來。
- 列點請用「・」或「-」加空格。

## 核心問答集
（下方 FAQ Articles 表中所有 Active 的 Q&A 會自動帶入）

## 可用行程類型
（從 Tour Types 主檔自動讀取，例如 OCEAN: Ocean Tour）

【客服人員備註】
（Chat Management 中針對該客人的備註會自動帶入）
`.trim()}</pre>
          </div>
        </details>
      </div>

      {/* ===== 階段指引 Section（報名前 / 報名後）===== */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm shadow-black/[0.03]">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">報名前 / 報名後 階段指引</h2>
            <p className="text-xs text-[#6b7280]">
              系統會依客人「有沒有成立的訂單」自動判斷階段（已付訂金/已完成＝報名後，其餘＝報名前），
              把對應的這段指引接在 System Prompt 後面，並只帶該階段 + 「兩階段」的 FAQ。
            </p>
          </div>
          <Button
            onClick={handleSaveInstructions}
            disabled={savingInstr || !instrChanged}
            size="sm"
            className="gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            {savingInstr ? "Saving..." : "Save"}
          </Button>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <Badge variant="outline" className={STAGE_BADGE.pre.className}>報名前</Badge>
              <span className="text-xs font-normal text-[#9ca3af]">售前諮詢、引導報名</span>
            </Label>
            <Textarea
              value={instrPreDraft}
              onChange={(e) => setInstrPreDraft(e.target.value)}
              className="min-h-[180px] font-mono text-sm"
              placeholder="留空則此階段不附加額外指引"
            />
          </div>
          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <Badge variant="outline" className={STAGE_BADGE.post.className}>報名後</Badge>
              <span className="text-xs font-normal text-[#9ca3af]">行前服務、付款與行程細節</span>
            </Label>
            <Textarea
              value={instrPostDraft}
              onChange={(e) => setInstrPostDraft(e.target.value)}
              className="min-h-[180px] font-mono text-sm"
              placeholder="留空則此階段不附加額外指引"
            />
          </div>
        </div>
        {instrChanged && (
          <p className="mt-2 text-xs text-amber-600">Unsaved changes</p>
        )}
      </div>

      {/* ===== Bot Keywords Section ===== */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm shadow-black/[0.03]">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">Bot Keywords</h2>
            <p className="text-xs text-[#6b7280]">設定觸發「轉真人客服」和「切回 AI」的關鍵字，用逗號分隔。</p>
          </div>
          <Button
            onClick={handleSaveKeywords}
            disabled={savingKeywords || !keywordsChanged}
            size="sm"
            className="gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            {savingKeywords ? "Saving..." : "Save"}
          </Button>
        </div>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>轉真人客服關鍵字 <span className="text-xs font-normal text-[#9ca3af]">（客人訊息包含任一關鍵字即觸發）</span></Label>
            <Textarea
              value={humanKwDraft}
              onChange={(e) => setHumanKwDraft(e.target.value)}
              className="min-h-[60px] font-mono text-sm"
              placeholder="真人客服, 轉接客服, 找客服, 人呢, 我要預約, 我要報價"
            />
          </div>
          <div className="space-y-2">
            <Label>切回 AI 關鍵字 <span className="text-xs font-normal text-[#9ca3af]">（客服人員說了這些就切回 AI 模式）</span></Label>
            <Textarea
              value={aiResumeKwDraft}
              onChange={(e) => setAiResumeKwDraft(e.target.value)}
              className="min-h-[60px] font-mono text-sm"
              placeholder="小編下班, 小編告退, 交給AI"
            />
          </div>
          <div className="space-y-2">
            <Label>忽略訊息關鍵字 <span className="text-xs font-normal text-[#9ca3af]">（訊息「完全等於」任一關鍵字時，AI 不回覆、不打 LLM；訊息仍會留在對話紀錄）</span></Label>
            <Textarea
              value={skipKwDraft}
              onChange={(e) => setSkipKwDraft(e.target.value)}
              className="min-h-[60px] font-mono text-sm"
              placeholder="海龜團行程表, 房間佈置, ENGOTOUR, proposal"
            />
            <p className="text-[11px] text-[#9ca3af]">比對方式為精確等值（去除前後空白後 ===），不是 substring。「房間佈置」會被忽略；「請問有佈置嗎」「房間佈置可以嗎」仍會正常回覆。</p>
          </div>
        </div>
        {keywordsChanged && (
          <p className="mt-2 text-xs text-amber-600">Unsaved changes</p>
        )}

        {/* Notify Group Status */}
        <div className="mt-4 rounded-lg border border-[#e5e7eb] bg-[#f9fafb] p-3">
          <Label>客服通知群組</Label>
          {notifyGroupId ? (
            <div className="mt-1">
              <p className="text-xs text-green-600">✅ 已設定，客人轉真人時會自動通知群組</p>
              <p className="mt-1 text-[10px] text-[#9ca3af]">Group ID: {notifyGroupId}</p>
              <p className="mt-1 text-xs text-[#9ca3af]">如需更換群組，在新群組中輸入 <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[#111827]">/setnotify</code> 即可覆蓋。</p>
            </div>
          ) : (
            <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-medium text-amber-800">⚠️ 尚未設定通知群組</p>
              <p className="mt-1.5 text-xs text-amber-700">設定步驟：</p>
              <ol className="mt-1 list-inside list-decimal space-y-0.5 text-xs text-amber-700">
                <li>將深深小助手 Bot 加入你們的<strong>客服 LINE 群組</strong></li>
                <li>在群組中輸入 <code className="rounded bg-white px-1.5 py-0.5 font-mono font-bold text-[#111827]">/setnotify</code></li>
                <li>Bot 回覆確認後即完成</li>
              </ol>
              <p className="mt-1.5 text-xs text-amber-600">完成後，客人觸發轉真人客服時，該群組會收到推播通知。</p>
            </div>
          )}
        </div>
      </div>

      {/* ===== 公司不開放期間 Section ===== */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 shadow-sm shadow-black/[0.03]">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">公司不開放期間</h2>
            <p className="text-xs text-[#6b7280]">休息日 / 颱風 / 整修等。客人查詢這些日期時 AI 會直接回「休息中」，不推任何方案。</p>
          </div>
          <Button onClick={openNewBlackout} size="sm" className="gap-1.5">
            + 新增
          </Button>
        </div>
        {blackouts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[#e5e7eb] bg-[#f9fafb] px-4 py-6 text-center text-xs text-[#9ca3af]">
            目前沒有任何不開放期間
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-[#e5e7eb]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[140px]">起始日</TableHead>
                  <TableHead className="w-[140px]">結束日</TableHead>
                  <TableHead>原因</TableHead>
                  <TableHead className="w-[90px]">狀態</TableHead>
                  <TableHead className="w-[100px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {blackouts.map((b) => (
                  <TableRow key={b.id} className={!b.active ? "opacity-50" : ""}>
                    <TableCell className="text-sm font-medium">{b.start_date}</TableCell>
                    <TableCell className="text-sm font-medium">{b.end_date}</TableCell>
                    <TableCell className="text-sm">{b.reason}</TableCell>
                    <TableCell>
                      <Badge
                        variant={b.active ? "default" : "secondary"}
                        className="cursor-pointer"
                        onClick={() => handleToggleBlackoutActive(b)}
                      >
                        {b.active ? "啟用" : "停用"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => openEditBlackout(b)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-red-400 hover:bg-red-50 hover:text-red-600"
                          onClick={() => handleDeleteBlackout(b)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* ===== FAQ Candidates Section (待審核) ===== */}
      {candidates.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-5 shadow-sm shadow-black/[0.03]">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                FAQ Candidates
                <Badge variant="default" className="ml-2 bg-amber-500 text-white">{candidates.length}</Badge>
              </h2>
              <p className="text-xs text-[#6b7280]">
                AI 答不出來 / 客人轉真人時自動收集的候選問題，審核通過會加入 FAQ Articles。
              </p>
            </div>
          </div>
          <div className="overflow-hidden rounded-lg border border-amber-200 bg-white">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[110px]">類型</TableHead>
                  <TableHead>客人原話</TableHead>
                  <TableHead className="w-[110px]">時間</TableHead>
                  <TableHead className="w-[140px] text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {candidates.map((c) => (
                  <Fragment key={c.id}>
                    <TableRow className="hover:bg-amber-50/50">
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={
                            c.trigger_type === "human_handoff"
                              ? "border-red-200 bg-red-50 text-red-700"
                              : "border-blue-200 bg-blue-50 text-blue-700"
                          }
                        >
                          {c.trigger_type === "human_handoff" ? "轉真人" : "AI 不確定"}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-[400px]">
                        <div className="text-sm font-medium text-[#111827]">{c.raw_question}</div>
                        {c.context && (
                          <button
                            className="mt-1 text-[10px] text-[#74a2b4] hover:text-[#5d8a9c]"
                            onClick={() => setExpandedCandidateId(expandedCandidateId === c.id ? null : c.id)}
                          >
                            {expandedCandidateId === c.id ? "收合上下文" : "查看上下文"}
                          </button>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className="text-xs text-[#6b7280]">
                          {new Date(c.created_at).toLocaleString("zh-TW", {
                            month: "numeric",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="sm"
                            className="gap-1 bg-green-600 hover:bg-green-700"
                            onClick={() => openApproveCandidate(c)}
                          >
                            <Check className="h-3.5 w-3.5" />
                            加入 FAQ
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-500 hover:bg-red-50 hover:text-red-700"
                            onClick={() => handleDismissCandidate(c)}
                          >
                            <XIcon className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                    {expandedCandidateId === c.id && c.context && (
                      <TableRow>
                        <TableCell colSpan={4} className="bg-[#f9fafb] p-3">
                          <pre className="whitespace-pre-wrap text-xs text-[#374151] font-mono">{c.context}</pre>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* ===== FAQ Articles Section ===== */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold text-[#111827]">FAQ Articles</h2>
          <Select value={filterCategory} onValueChange={(v) => v && setFilterCategory(v)}>
            <SelectTrigger className="h-8 w-[140px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Categories</SelectItem>
              {CATEGORIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-[#9ca3af]">{filtered.length} articles</span>
        </div>
        <button
          onClick={openNewArticle}
          className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
        >
          + Add Article
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[40px]">#</TableHead>
              <TableHead className="w-[90px]">Category</TableHead>
              <TableHead className="w-[80px]">階段</TableHead>
              <TableHead>Question</TableHead>
              <TableHead>Keywords</TableHead>
              <TableHead className="w-[100px]">Status</TableHead>
              <TableHead className="w-[80px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  Loading...
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  No articles found
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="text-xs text-[#9ca3af]">{a.sort_order}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-xs">
                      {CATEGORIES.find((c) => c.value === a.category)?.label || a.category}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`text-xs ${STAGE_BADGE[a.stage || "both"].className}`}>
                      {STAGE_BADGE[a.stage || "both"].label}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[300px]">
                    <div className="truncate text-sm font-medium">{a.question}</div>
                    <div className="mt-0.5 truncate text-xs text-[#6b7280]">{a.answer.slice(0, 80)}...</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {(a.keywords || []).slice(0, 4).map((kw) => (
                        <span key={kw} className="rounded bg-[#f3f4f6] px-1.5 py-0.5 text-[10px] text-[#6b7280]">
                          {kw}
                        </span>
                      ))}
                      {(a.keywords || []).length > 4 && (
                        <span className="text-[10px] text-[#9ca3af]">+{a.keywords.length - 4}</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={a.active ? "default" : "secondary"}
                      className="cursor-pointer"
                      onClick={() => handleToggleActive(a)}
                    >
                      {a.active ? "Active" : "Inactive"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEditArticle(a)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-400 hover:text-red-600 hover:bg-red-50"
                        onClick={() => setDeleteTarget(a)}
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

      {/* Article Edit/Create Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[90vh] max-w-lg flex-col">
          <DialogHeader>
            <DialogTitle>
              {(editing as any)?.id ? "Edit Article" : "New Article"}
            </DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="-mr-2 flex-1 space-y-4 overflow-y-auto pr-2 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Category</Label>
                  <Select
                    value={editing.category || "general"}
                    onValueChange={(v) => handleChange("category", v)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map((c) => (
                        <SelectItem key={c.value} value={c.value}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Sort Order</Label>
                  <Input
                    type="number"
                    value={editing.sort_order || 0}
                    onChange={(e) => handleChange("sort_order", parseInt(e.target.value) || 0)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>適用階段</Label>
                <Select
                  value={editing.stage || "both"}
                  onValueChange={(v) => handleChange("stage", v as Stage)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STAGES.map((s) => (
                      <SelectItem key={s.value} value={s.value}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-[#9ca3af]">
                  {STAGES.find((s) => s.value === (editing.stage || "both"))?.hint}
                  ：報名後＝已付訂金或已完成訂單的客人，其餘都算報名前。
                </p>
              </div>
              <div className="space-y-2">
                <Label>Question</Label>
                <Input
                  placeholder="e.g. 有哪些行程可以參加？"
                  value={editing.question || ""}
                  onChange={(e) => handleChange("question", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Answer</Label>
                  {(() => {
                    const len = (editing.answer || "").length;
                    const over = len > 200;
                    return (
                      <span className={`text-xs ${over ? "font-semibold text-amber-600" : "text-[#9ca3af]"}`}>
                        {len} / 200{over ? "（超過建議長度，仍可儲存）" : ""}
                      </span>
                    );
                  })()}
                </div>
                <Textarea
                  placeholder="完整回答內容..."
                  className="min-h-[150px]"
                  value={editing.answer || ""}
                  onChange={(e) => handleChange("answer", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Keywords</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSuggestKeywords}
                    disabled={suggestingKeywords}
                    className="h-7 gap-1 px-2 text-[11px]"
                  >
                    <Sparkles className="h-3 w-3" />
                    {suggestingKeywords ? "AI 思考中..." : "AI 建議"}
                  </Button>
                </div>
                <Input
                  placeholder="逗號分隔，如：行程, 團, tour, 玩什麼"
                  value={keywordsInput}
                  onChange={(e) => setKeywordsInput(e.target.value)}
                />
                <p className="text-xs text-[#9ca3af]">用於快速比對使用者訊息，多個關鍵字用逗號分隔。可按「AI 建議」自動補（會跟現有 keywords 合併去重）</p>
              </div>
              <div className="space-y-2">
                <Label>圖片附件 <span className="text-xs font-normal text-[#9ca3af]">（AI 回答此題時會一併傳給客人）</span></Label>
                <div className="flex flex-wrap gap-2">
                  {(editing.images || []).map((url) => (
                    <div key={url} className="relative h-20 w-20 overflow-hidden rounded-lg border border-[#e5e7eb]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt="" className="h-full w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(url)}
                        className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
                      >
                        <XIcon className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#d1d5db] text-xs text-[#6b7280] hover:border-[#74a2b4] hover:text-[#74a2b4]">
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={uploadingImage}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleImageUpload(f);
                        e.target.value = "";
                      }}
                    />
                    {uploadingImage ? "上傳中..." : "+ 上傳"}
                  </label>
                </div>
                <p className="text-xs text-[#9ca3af]">支援 JPG / PNG，單張上限 5MB</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveArticle} disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 公司不開放期間 Edit Dialog */}
      <Dialog open={blackoutDialogOpen} onOpenChange={setBlackoutDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{(editingBlackout as any)?.id ? "編輯不開放期間" : "新增不開放期間"}</DialogTitle>
          </DialogHeader>
          {editingBlackout && (
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>起始日</Label>
                  <Input
                    type="date"
                    value={editingBlackout.start_date || ""}
                    onChange={(e) => setEditingBlackout({ ...editingBlackout, start_date: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>結束日</Label>
                  <Input
                    type="date"
                    value={editingBlackout.end_date || ""}
                    onChange={(e) => setEditingBlackout({ ...editingBlackout, end_date: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>原因</Label>
                <Input
                  placeholder="例：公司休息、颱風暫停、整修"
                  value={editingBlackout.reason || ""}
                  onChange={(e) => setEditingBlackout({ ...editingBlackout, reason: e.target.value })}
                />
                <p className="text-xs text-[#9ca3af]">AI 會把這段文字夾進回覆給客人。建議簡短明確。</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setBlackoutDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveBlackout} disabled={savingBlackout}>
              {savingBlackout ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Prompt Preview Dialog */}
      <Dialog
        open={previewDialogOpen}
        onOpenChange={(open) => {
          setPreviewDialogOpen(open);
          if (open) handlePreviewPrompt();
        }}
      >
        <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col">
          <DialogHeader>
            <DialogTitle>Prompt Preview — AI 實際收到什麼</DialogTitle>
          </DialogHeader>

          <div className="flex items-center gap-2 border-b pb-3">
            <Select value={previewStage} onValueChange={(v) => v && setPreviewStage(v as "pre" | "post")}>
              <SelectTrigger className="h-9 w-[110px] text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pre">報名前</SelectItem>
                <SelectItem value="post">報名後</SelectItem>
              </SelectContent>
            </Select>
            <Input
              placeholder="（可選）輸入測試訊息，例如「機票多少錢」"
              value={previewTestMessage}
              onChange={(e) => setPreviewTestMessage(e.target.value)}
              className="text-sm"
            />
            <Button
              onClick={handlePreviewPrompt}
              disabled={previewLoading}
              size="sm"
            >
              {previewLoading ? "Loading..." : "重新組裝"}
            </Button>
          </div>

          {previewStats && (
            <div className="rounded-md bg-[#f9fafb] px-3 py-2 text-xs text-[#374151]">
              <span className="font-semibold">總長度：</span> {previewStats.totalChars.toLocaleString()} 字
              {" · "}
              <span className="font-semibold">FAQ：</span> {previewStats.filteredArticles} / {previewStats.totalArticles} 條
              {previewTestMessage && previewStats.filteredArticles < previewStats.totalArticles && (
                <span className="ml-2 text-[#74a2b4]">（已用 keyword filter 篩選）</span>
              )}
            </div>
          )}

          <div className="flex-1 space-y-3 overflow-y-auto py-2">
            {previewSections.length === 0 && !previewLoading && (
              <p className="text-center text-sm text-[#9ca3af]">按上方「重新組裝」開始</p>
            )}
            {previewSections.map((s, i) => (
              <details key={i} className="rounded-lg border border-[#e5e7eb]" open={i < 3}>
                <summary className="cursor-pointer bg-[#f9fafb] px-3 py-2 text-sm font-semibold text-[#111827] hover:bg-[#f3f4f6]">
                  {s.title}
                  <span className="ml-2 text-[10px] font-normal text-[#9ca3af]">{s.source}</span>
                  <span className="ml-2 text-[10px] font-normal text-[#9ca3af]">· {s.content.length} 字</span>
                </summary>
                <pre className="whitespace-pre-wrap px-3 py-2 text-xs text-[#374151] font-mono leading-relaxed">{s.content}</pre>
              </details>
            ))}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setPreviewDialogOpen(false)}>
              關閉
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Article?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">This action cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDeleteArticle} disabled={deleting}>
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
