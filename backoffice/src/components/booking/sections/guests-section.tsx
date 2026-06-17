"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { Trash2, Pencil, Upload, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface Guest {
  id: string;
  name_zh: string | null;
  name_en: string;
  age: number | null;
  gender: string | null;
  passport_file_url: string | null;
  is_cancelled: boolean;
  birthday: string | null;
}

export function GuestsSection({ bookingId }: { bookingId: string }) {
  const supabase = createClient();
  const [guests, setGuests] = useState<Guest[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<Guest> | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Guest | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);

  const fetch = useCallback(async () => {
    const { data } = await supabase
      .from("guests")
      .select("*")
      .eq("booking_id", bookingId)
      .order("created_at");
    setGuests((data as Guest[]) || []);
  }, [bookingId]);

  useEffect(() => { fetch(); }, [fetch]);

  function openNew() {
    setEditing({ is_cancelled: false, birthday: null, gender: null });
    setDialogOpen(true);
  }

  async function handleSave() {
    if (!editing?.name_en) { toast.error("English name is required"); return; }
    setSaving(true);
    // Only send known editable fields — avoid passing DB-managed columns (booking_id, created_at…)
    const e = editing as any;
    const payload: Record<string, unknown> = {
      name_en:           e.name_en ?? "",
      name_zh:           e.name_zh ?? null,
      age:               e.age ?? null,
      gender:            e.gender ?? null,
      birthday:          e.birthday || null,
      is_cancelled:      e.is_cancelled ?? false,
      passport_file_url: e.passport_file_url ?? null,
    };
    let error;
    if (e.id) {
      ({ error } = await supabase.from("guests").update(payload).eq("id", e.id));
    } else {
      ({ error } = await supabase.from("guests").insert({ ...payload, booking_id: bookingId }));
    }
    if (error) toast.error(error.message);
    else { toast.success("Saved"); setDialogOpen(false); fetch(); }
    setSaving(false);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    await supabase.from("guests").delete().eq("id", deleteTarget.id);
    setDeleteTarget(null);
    setDeleting(false);
    fetch();
  }

  function parseBulkText(text: string) {
    // 全形括號 →半形,讓後面 (M)/(F) 偵測與抓取一致
    const trimmed = text.replace(/（/g, "(").replace(/）/g, ")").trim();

    // ── Format 2: label-colon blocks (e.g. 中文姓名：許程凱) ──────────────
    // Detect by presence of full-width colon ：
    if (trimmed.includes("：")) {
      const blocks = trimmed.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
      return blocks.flatMap((block) => {
        const kv: Record<string, string> = {};
        for (const line of block.split("\n")) {
          const idx = line.search(/[：:]/);
          if (idx > 0) {
            kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          }
        }

        // name_zh: 中文姓名
        const name_zh = Object.entries(kv).find(([k]) => k.includes("中文") || k.includes("姓名"))?.[1]?.trim() || null;

        // name_en: 英文拼音 / 護照
        const name_en_raw = Object.entries(kv).find(([k]) => k.includes("英文") || k.includes("拼音") || k.includes("護照"))?.[1] || "";
        // Normalize: "HSU, CHENG-KAI" → "HSU CHENG-KAI"
        const name_en = name_en_raw.replace(/,/g, "").replace(/\s+/g, " ").trim().toUpperCase();

        // birthday + age: 西元生日 / 年紀
        const dobRaw = Object.entries(kv).find(([k]) => k.includes("生日") || k.includes("年紀") || k.includes("出生"))?.[1] || "";
        const dobMatch = dobRaw.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
        const birthday = dobMatch
          ? `${dobMatch[1]}-${dobMatch[2].padStart(2, "0")}-${dobMatch[3].padStart(2, "0")}`
          : null;
        // Age: after ，or ,
        const ageMatch = dobRaw.match(/[，,]\s*(\d+)/);
        const age = ageMatch
          ? parseInt(ageMatch[1])
          : birthday
            ? (() => {
                const today = new Date(); const b = new Date(birthday);
                let a = today.getFullYear() - b.getFullYear();
                if (today.getMonth() < b.getMonth() || (today.getMonth() === b.getMonth() && today.getDate() < b.getDate())) a--;
                return a;
              })()
            : null;

        // gender: 性別
        const genderRaw = Object.entries(kv).find(([k]) => k.includes("性別"))?.[1]?.trim().toUpperCase() || "";
        const gender = genderRaw.startsWith("F") ? "F" : genderRaw.startsWith("M") ? "M" : null;

        if (!name_en && !name_zh) return [];
        return [{ name_en, age, name_zh, birthday, gender }];
      }).filter((g) => g.name_en.length > 0 || !!g.name_zh);
    }

    // ── Format 3: "中文 English(M/F)\nYYYY.MM.DD(age)" blocks ───────────
    // Detect by (F) or (M) gender marker in the text
    if (/\([MFmf]\)/.test(trimmed)) {
      const blocks = trimmed.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
      return blocks.flatMap((block) => {
        const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);

        let name_zh: string | null = null;
        let name_en = "";
        let gender: "M" | "F" | null = null;
        let birthday: string | null = null;
        let age: number | null = null;

        for (const line of lines) {
          // 含 (M)/(F) 的英文行,前面可能有中文姓名前綴
          const genderLine = line.match(/^([\u4e00-\u9fff]+)?\s*([A-Za-z][^()]*?)\s*\(([MFmf])\)$/);
          if (genderLine) {
            if (genderLine[1] && !name_zh) name_zh = genderLine[1].trim();
            name_en = genderLine[2].trim().replace(/\s*,\s*/g, ",").replace(/\s+-\s+/g, "-").toUpperCase();
            gender = genderLine[3].toUpperCase() as "M" | "F";
            continue;
          }

          // DOB 行: 1978.01.02 或 1996.05.19(30) 同行帶年紀
          const dobLine = line.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:\s*\((\d+)\))?$/);
          if (dobLine) {
            birthday = `${dobLine[1]}-${dobLine[2].padStart(2, "0")}-${dobLine[3].padStart(2, "0")}`;
            if (dobLine[4]) age = parseInt(dobLine[4]);
            continue;
          }

          // 單獨年紀行: (48)
          const ageOnly = line.match(/^\((\d+)\)$/);
          if (ageOnly) {
            age = parseInt(ageOnly[1]);
            continue;
          }

          // 純中文行 (沒被 gender / dob / age 認領的中文名)
          if (/^[\u4e00-\u9fff]+$/.test(line) && !name_zh) {
            name_zh = line;
            continue;
          }
        }

        // 有生日但沒抓到年紀,以今天回推
        if (age == null && birthday) {
          const today = new Date(); const b = new Date(birthday);
          age = today.getFullYear() - b.getFullYear();
          if (today.getMonth() < b.getMonth() || (today.getMonth() === b.getMonth() && today.getDate() < b.getDate())) age--;
        }

        if (!name_en && !name_zh) return [];
        return [{ name_en, name_zh, gender, birthday, age }];
      }).filter((g) => g.name_en.length > 0 || !!g.name_zh);
    }

    // ── Format 1: tab-separated (English name → age → Chinese name) ──────
    return text.split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const cols = line.split("\t").map((c) => c.trim());
        return {
          name_en: cols[0] || "",
          age: cols[1] ? parseInt(cols[1]) || null : null,
          name_zh: cols[2] || null,
          birthday: null as string | null,
          gender: null as string | null,
        };
      })
      .filter((g) => g.name_en.length > 0);
  }

  // 緩存 parse 結果, 避免 textarea 每打一個字就 parse 兩次 (preview + Save 按鈕 disabled 都要 parse)
  const parsedBulk = useMemo(() => parseBulkText(bulkText), [bulkText]);

  async function handleBulkSave() {
    const rows = parsedBulk;
    if (rows.length === 0) { toast.error("No valid rows found"); return; }
    setBulkSaving(true);
    const { error } = await supabase.from("guests").insert(
      rows.map((r) => ({ ...r, booking_id: bookingId, is_cancelled: false }))
    );
    if (error) toast.error(error.message);
    else {
      toast.success(`${rows.length} guests imported`);
      setBulkOpen(false);
      setBulkText("");
      fetch();
    }
    setBulkSaving(false);
  }

  async function toggleCancel(g: Guest) {
    await supabase.from("guests").update({ is_cancelled: !g.is_cancelled }).eq("id", g.id);
    fetch();
  }

  const activePax = guests.filter((g) => !g.is_cancelled).length;

  return (
    <div className="rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
      <div className="flex items-center justify-between border-b border-[#e5e7eb] px-5 py-3">
        <div className="flex items-center gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#111827]"><Users className="h-4 w-4 text-[#74a2b4]" />Guests</h3>
          <Badge variant="outline">{activePax} pax</Badge>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setBulkOpen(true)} className="flex items-center gap-1.5 rounded-md border border-[#e5e7eb] px-3 py-1.5 text-xs font-medium text-[#6b7280] hover:bg-[#f3f4f6]">
            <Upload className="h-3.5 w-3.5" /> Bulk Import
          </button>
          <button onClick={openNew} className="rounded-md bg-[#74a2b4] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#628d9e]">
            + Add Guest
          </button>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>English Name</TableHead>
            <TableHead>Chinese Name</TableHead>
            <TableHead className="w-[50px]">Sex</TableHead>
            <TableHead className="w-[60px]">Age</TableHead>
            <TableHead>Birthday</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-[80px]" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {guests.length === 0 ? (
            <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No guests</TableCell></TableRow>
          ) : guests.map((g) => (
            <TableRow key={g.id} className={g.is_cancelled ? "opacity-50" : ""}>
              <TableCell className="font-medium">{g.name_en}</TableCell>
              <TableCell>{g.name_zh || "-"}</TableCell>
              <TableCell>
                {g.gender === "M" ? <span className="text-blue-500 font-medium text-xs">M</span>
                  : g.gender === "F" ? <span className="text-pink-500 font-medium text-xs">F</span>
                  : <span className="text-[#d1d5db]">-</span>}
              </TableCell>
              <TableCell>{g.age ?? "-"}</TableCell>
              <TableCell>
                {g.birthday ? <span title={g.birthday}>🎂 {g.birthday.slice(5)}</span> : "-"}
              </TableCell>
              <TableCell>
                <Badge
                  variant={g.is_cancelled ? "destructive" : "default"}
                  className="cursor-pointer"
                  onClick={() => toggleCancel(g)}
                >
                  {g.is_cancelled ? "Cancelled" : "Active"}
                </Badge>
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => { setEditing({ ...g }); setDialogOpen(true); }}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="sm" className="text-red-400 hover:text-red-600 hover:bg-red-50" onClick={() => setDeleteTarget(g)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{(editing as any)?.id ? "Edit Guest" : "New Guest"}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3 py-2">
              <div className="space-y-1.5">
                <Label>English Name *</Label>
                <Input value={editing.name_en || ""} onChange={(e) => setEditing((p) => p ? { ...p, name_en: e.target.value } : p)} />
              </div>
              <div className="space-y-1.5">
                <Label>Chinese Name</Label>
                <Input value={editing.name_zh || ""} onChange={(e) => setEditing((p) => p ? { ...p, name_zh: e.target.value } : p)} />
              </div>
              <div className="flex gap-4">
                <div className="flex-1 space-y-1.5">
                  <Label>Age</Label>
                  <Input type="number" value={editing.age ?? ""} onChange={(e) => setEditing((p) => p ? { ...p, age: e.target.value ? parseInt(e.target.value) : null } : p)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Sex</Label>
                  <div className="flex gap-1">
                    {(["M", "F", null] as const).map((v) => (
                      <button
                        key={String(v)}
                        type="button"
                        onClick={() => setEditing((p) => p ? { ...p, gender: v } : p)}
                        className={`rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
                          (editing as any).gender === v
                            ? v === "M" ? "border-blue-400 bg-blue-50 text-blue-600"
                              : v === "F" ? "border-pink-400 bg-pink-50 text-pink-600"
                              : "border-[#d1d5db] bg-[#f9fafb] text-[#6b7280]"
                            : "border-[#e5e7eb] text-[#6b7280] hover:bg-[#f9fafb]"
                        }`}
                      >
                        {v === null ? "-" : v}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!editing.birthday}
                    onChange={(e) => setEditing((p) => p ? { ...p, birthday: e.target.checked ? "" : null } : p)}
                    className="h-4 w-4 rounded border-[#d1d5db] accent-[#74a2b4]"
                  />
                  <span className="text-sm font-medium">🎂 Birthday</span>
                </label>
                {editing.birthday !== null && editing.birthday !== undefined && (
                  <Input
                    type="date"
                    value={editing.birthday || ""}
                    onChange={(e) => setEditing((p) => p ? { ...p, birthday: e.target.value || null } : p)}
                  />
                )}
              </div>
            </div>
          )}
          <DialogFooter>
            <button onClick={() => setDialogOpen(false)} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">Cancel</button>
            <button onClick={handleSave} disabled={saving} className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e] disabled:opacity-50">
              {saving ? "Saving..." : "Save"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Bulk Import Guests</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-xs text-[#6b7280] space-y-1">
              支援三種格式，自動辨識：<br />
              <span className="font-semibold text-[#374151]">① 試算表格式</span>（Tab 分隔，每行一人）<br />
              <span className="font-mono text-[#111827]">英文姓名 → 年齡 → 中文姓名</span><br />
              <span className="font-semibold text-[#374151]">② 問卷格式</span>（含「：」的標籤，空行分隔每人）<br />
              <span className="font-mono text-[#111827]">中文姓名：⋯ / 英文拼音：⋯ / 生日：⋯</span><br />
              <span className="font-semibold text-[#374151]">③ 名單格式</span>（空行分隔每人）<br />
              <span className="font-mono text-[#111827]">丁尹茜 Ting,Yin-Chien(F) / 1996.05.19(30)</span>
            </p>
            <Textarea
              rows={10}
              placeholder={"LIN PEI YI\t40\t林佩怡\nCHANG HSIN CHIEH\t40\t張信傑"}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              className="font-mono text-xs"
            />
            {bulkText.trim() && (
              <p className="text-xs text-[#6b7280]">
                解析到 <span className="font-semibold text-[#111827]">{parsedBulk.length}</span> 筆資料
              </p>
            )}
          </div>
          <DialogFooter>
            <button onClick={() => { setBulkOpen(false); setBulkText(""); }} className="rounded-md border border-[#e5e7eb] px-4 py-2 text-sm hover:bg-[#f3f4f6]">Cancel</button>
            <button onClick={handleBulkSave} disabled={bulkSaving || parsedBulk.length === 0} className="rounded-md bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white hover:bg-[#628d9e] disabled:opacity-50">
              {bulkSaving ? "Importing..." : `Import ${parsedBulk.length} Guests`}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Delete Guest?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{deleteTarget?.name_en} — This action cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
