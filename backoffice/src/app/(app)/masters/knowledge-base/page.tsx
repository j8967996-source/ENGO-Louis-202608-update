"use client";

import { useEffect, useState, useCallback } from "react";
import { Trash2, Pencil, Save, GripVertical } from "lucide-react";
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
}

interface KBArticle {
  id: string;
  category: string;
  question: string;
  answer: string;
  keywords: string[];
  sort_order: number;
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

export default function KnowledgeBasePage() {
  const supabase = createClient();

  // --- System Prompt ---
  const [settings, setSettings] = useState<KBSettings | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const [savingPrompt, setSavingPrompt] = useState(false);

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

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [settingsRes, articlesRes, aiConfigRes] = await Promise.all([
      supabase.from("kb_settings").select("*").limit(1).single(),
      supabase.from("kb_articles").select("*").order("sort_order", { ascending: true }),
      supabase.from("ai_config").select("id, human_keywords, ai_resume_keywords, skip_exact_keywords, notify_group_id").limit(1).single(),
    ]);
    if (settingsRes.data) {
      setSettings(settingsRes.data as KBSettings);
      setPromptDraft((settingsRes.data as KBSettings).system_prompt);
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
    setEditing({
      category: "general",
      question: "",
      answer: "",
      keywords: [],
      sort_order: articles.length + 1,
      active: true,
    });
    setKeywordsInput("");
    setDialogOpen(true);
  }

  function openEditArticle(row: KBArticle) {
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
              <TableHead>Question</TableHead>
              <TableHead>Keywords</TableHead>
              <TableHead className="w-[100px]">Status</TableHead>
              <TableHead className="w-[80px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  Loading...
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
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
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {(editing as any)?.id ? "Edit Article" : "New Article"}
            </DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-4 py-2">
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
                <Label>Question</Label>
                <Input
                  placeholder="e.g. 有哪些行程可以參加？"
                  value={editing.question || ""}
                  onChange={(e) => handleChange("question", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Answer</Label>
                <Textarea
                  placeholder="完整回答內容..."
                  className="min-h-[150px]"
                  value={editing.answer || ""}
                  onChange={(e) => handleChange("answer", e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Keywords</Label>
                <Input
                  placeholder="逗號分隔，如：行程, 團, tour, 玩什麼"
                  value={keywordsInput}
                  onChange={(e) => setKeywordsInput(e.target.value)}
                />
                <p className="text-xs text-[#9ca3af]">用於快速比對使用者訊息，多個關鍵字用逗號分隔</p>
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
