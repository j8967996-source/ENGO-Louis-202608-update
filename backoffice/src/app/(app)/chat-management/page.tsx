"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { X, ArrowLeft, StickyNote, Trash2, Plus } from "lucide-react";

interface ChatUser {
  line_user_id: string;
  display_name: string | null;
  status: "ai" | "human";
  tokens_used: number;
  switched_at: string;
  created_at: string;
  last_message?: string;
  last_message_at?: string;
  last_role?: string;
  bookings?: { id: string; booking_number: string; status: string }[];
}

const bookingStatusLabel: Record<string, { label: string; class: string }> = {
  draft:     { label: "待確認", class: "bg-gray-100 text-gray-600" },
  quoted:    { label: "已報價", class: "bg-purple-100 text-purple-700" },
  open:      { label: "已接單", class: "bg-blue-100 text-blue-700" },
  completed: { label: "完成",   class: "bg-green-100 text-green-700" },
  cancelled: { label: "取消",   class: "bg-red-100 text-red-600" },
};

interface Note {
  id: number;
  line_user_id: string;
  content: string;
  created_by: string;
  created_at: string;
}

export default function ChatManagementPage() {
  const supabase = createClient();
  const [users, setUsers] = useState<ChatUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState("Staff");
  // 本月 token 總用量（含所有用戶，不只最近 7 天活躍的）
  const [monthStats, setMonthStats] = useState<{ totalTokens: number; userCount: number }>({ totalTokens: 0, userCount: 0 });

  // Notes panel
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [noteInput, setNoteInput] = useState("");
  const [saving, setSaving] = useState(false);

  const selectedUser = users.find((u) => u.line_user_id === selectedUserId) || null;

  // 取得登入用戶名
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) {
        setCurrentUser(user.user_metadata?.username || user.email?.split("@")[0] || "Staff");
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- User list ----
  const fetchUsers = useCallback(async () => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: recentMessages } = await supabase
      .from("messages")
      .select("line_user_id, content, role, created_at")
      .gte("created_at", sevenDaysAgo)
      .order("created_at", { ascending: false });

    if (!recentMessages || recentMessages.length === 0) {
      setUsers([]);
      setLoading(false);
      return;
    }

    const lastMessageMap = new Map<string, { content: string; role: string; created_at: string }>();
    for (const msg of recentMessages) {
      if (!lastMessageMap.has(msg.line_user_id)) {
        lastMessageMap.set(msg.line_user_id, { content: msg.content, role: msg.role, created_at: msg.created_at });
      }
    }

    const userIds = Array.from(lastMessageMap.keys());

    const [{ data: statuses }, { data: bookingsData }] = await Promise.all([
      supabase.from("user_status").select("*").in("line_user_id", userIds),
      supabase.from("bookings").select("id, booking_number, status, line_user_id").in("line_user_id", userIds).neq("status", "cancelled").order("created_at", { ascending: false }),
    ]);

    const statusMap = new Map<string, any>();
    if (statuses) for (const s of statuses) statusMap.set(s.line_user_id, s);

    const bookingsMap = new Map<string, { id: string; booking_number: string; status: string }[]>();
    if (bookingsData) {
      for (const b of bookingsData) {
        if (!bookingsMap.has(b.line_user_id)) bookingsMap.set(b.line_user_id, []);
        bookingsMap.get(b.line_user_id)!.push({ id: b.id, booking_number: b.booking_number, status: b.status });
      }
    }

    const merged: ChatUser[] = userIds.map((uid) => {
      const status = statusMap.get(uid);
      const lastMsg = lastMessageMap.get(uid)!;
      return {
        line_user_id: uid,
        display_name: status?.display_name || null,
        status: status?.status || "ai",
        tokens_used: status?.tokens_used || 0,
        switched_at: status?.switched_at || "",
        created_at: status?.created_at || "",
        last_message: lastMsg.content,
        last_message_at: lastMsg.created_at,
        last_role: lastMsg.role,
        bookings: bookingsMap.get(uid) || [],
      };
    });

    merged.sort((a, b) => {
      if (a.status === "human" && b.status !== "human") return -1;
      if (a.status !== "human" && b.status === "human") return 1;
      return (new Date(b.last_message_at || 0).getTime()) - (new Date(a.last_message_at || 0).getTime());
    });

    setUsers(merged);
    setLoading(false);

    // 抓本月 token 總用量（只算 tokens_reset_at 在本月內的 row，避免舊資料污染）
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const { data: monthlyStatuses } = await supabase
      .from("user_status")
      .select("tokens_used, tokens_reset_at")
      .gte("tokens_reset_at", monthStart.toISOString());
    const totalTokens = (monthlyStatuses || []).reduce((sum, s) => sum + (s.tokens_used || 0), 0);
    setMonthStats({ totalTokens, userCount: monthlyStatuses?.length || 0 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Realtime ----
  useEffect(() => {
    fetchUsers();

    const channel = supabase
      .channel("chat-mgmt")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, () => fetchUsers())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "user_status" }, () => fetchUsers())
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchUsers]);

  // ---- Notes ----
  async function fetchNotes(lineUserId: string) {
    setNotesLoading(true);
    const { data } = await supabase
      .from("customer_notes")
      .select("*")
      .eq("line_user_id", lineUserId)
      .order("created_at", { ascending: false });
    setNotes((data as Note[]) || []);
    setNotesLoading(false);
  }

  function openNotes(userId: string) {
    setSelectedUserId(userId);
    setNoteInput("");
    fetchNotes(userId);
  }

  function closeNotes() {
    setSelectedUserId(null);
    setNotes([]);
    setNoteInput("");
  }

  async function addNote() {
    if (!noteInput.trim() || !selectedUserId || saving) return;

    const text = noteInput.trim();
    setNoteInput("");
    setSaving(true);

    const { error } = await supabase.from("customer_notes").insert({
      line_user_id: selectedUserId,
      content: text,
      created_by: currentUser,
    });

    if (error) {
      toast.error(error.message);
      setNoteInput(text);
    } else {
      fetchNotes(selectedUserId);
    }
    setSaving(false);
  }

  async function deleteNote(noteId: number) {
    const { error } = await supabase.from("customer_notes").delete().eq("id", noteId);
    if (error) {
      toast.error(error.message);
    } else if (selectedUserId) {
      fetchNotes(selectedUserId);
    }
  }

  // ---- Toggle status ----
  async function toggleStatus(userId: string, e?: React.MouseEvent) {
    e?.stopPropagation();
    const user = users.find((u) => u.line_user_id === userId);
    if (!user) return;

    setTogglingId(userId);
    const newStatus = user.status === "human" ? "ai" : "human";

    const { error } = await supabase.from("user_status").upsert({
      line_user_id: userId,
      status: newStatus,
      switched_at: new Date().toISOString(),
    });

    if (error) {
      toast.error(error.message);
    } else {
      toast.success(newStatus === "human" ? "已切換為真人模式" : "已切回 AI 模式");
      fetchUsers();
    }
    setTogglingId(null);
  }

  // ---- Helpers ----
  function formatTime(dateStr: string | undefined) {
    if (!dateStr) return "-";
    const diff = Date.now() - new Date(dateStr).getTime();
    const min = Math.floor(diff / 60000);
    if (min < 1) return "剛剛";
    if (min < 60) return `${min} 分鐘前`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} 小時前`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day} 天前`;
    return new Date(dateStr).toLocaleDateString("zh-TW");
  }

  function formatNoteTime(dateStr: string) {
    return new Date(dateStr).toLocaleString("zh-TW", {
      year: "numeric", month: "numeric", day: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  }

  function truncate(str: string | undefined, len: number) {
    if (!str) return "-";
    return str.length > len ? str.slice(0, len) + "..." : str;
  }

  function displayName(user: ChatUser) {
    return user.display_name || user.line_user_id.slice(0, 10) + "...";
  }

  function formatTokens(n: number) {
    if (n >= 10000) return `${(n / 10000).toFixed(1)}萬`;
    return n.toLocaleString("zh-TW");
  }
  // Claude Sonnet 約 $3/M input tokens, $15/M output tokens；我們沒拆 input/output，用 $6/M 折衷
  function estimateUsd(tokens: number) {
    return (tokens * 6) / 1_000_000;
  }

  const humanCount = users.filter((u) => u.status === "human").length;

  return (
    <div className="flex h-[calc(100vh-60px-3rem)] gap-4">
      {/* Left: User list */}
      <div className={`flex flex-col min-w-0 ${selectedUserId ? "hidden lg:flex lg:w-[50%]" : "w-full"}`}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-lg font-semibold text-[#111827]">Chat Management</h1>
            <p className="text-xs text-[#6b7280]">管理客人對話狀態，點擊客人可新增備註</p>
          </div>
          <div className="flex items-center gap-3">
            {humanCount > 0 && (
              <Badge variant="destructive" className="text-xs">{humanCount} 位等待真人回覆</Badge>
            )}
            <Button variant="outline" size="sm" onClick={() => { setLoading(true); fetchUsers(); }}>
              重新整理
            </Button>
          </div>
        </div>

        {/* 本月 AI 用量總覽 */}
        <div className="mb-4 grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 shadow-sm">
            <div className="text-[10px] text-[#9ca3af]">本月活躍用戶</div>
            <div className="text-lg font-semibold text-[#111827]">{monthStats.userCount}</div>
          </div>
          <div className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 shadow-sm">
            <div className="text-[10px] text-[#9ca3af]">本月 Token 用量</div>
            <div className="text-lg font-semibold text-[#111827]">{formatTokens(monthStats.totalTokens)}</div>
          </div>
          <div className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 shadow-sm">
            <div className="text-[10px] text-[#9ca3af]">預估成本（粗估）</div>
            <div className="text-lg font-semibold text-[#111827]">${estimateUsd(monthStats.totalTokens).toFixed(2)} USD</div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[80px]">狀態</TableHead>
                <TableHead>客人</TableHead>
                <TableHead>訂單</TableHead>
                <TableHead>最後訊息</TableHead>
                <TableHead className="w-[80px] text-right">Token</TableHead>
                <TableHead className="w-[100px]">時間</TableHead>
                <TableHead className="w-[100px]">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">Loading...</TableCell>
                </TableRow>
              ) : users.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">最近 7 天沒有對話紀錄</TableCell>
                </TableRow>
              ) : (
                users.map((user) => (
                  <TableRow
                    key={user.line_user_id}
                    className={`cursor-pointer transition-colors ${
                      selectedUserId === user.line_user_id
                        ? "bg-[#74a2b4]/10"
                        : user.status === "human" ? "bg-red-50/50 hover:bg-red-50" : "hover:bg-[#f9fafb]"
                    }`}
                    onClick={() => openNotes(user.line_user_id)}
                  >
                    <TableCell>
                      <Badge variant={user.status === "human" ? "destructive" : "default"} className="text-xs">
                        {user.status === "human" ? "真人" : "AI"}
                      </Badge>
                    </TableCell>
                    <TableCell><div className="text-sm font-medium">{displayName(user)}</div></TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {user.bookings && user.bookings.length > 0 ? user.bookings.map((b) => {
                          const st = bookingStatusLabel[b.status] || { label: b.status, class: "bg-gray-100 text-gray-600" };
                          return (
                            <a
                              key={b.id}
                              href={`/bookings/${b.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${st.class} hover:opacity-80`}
                            >
                              {b.booking_number.slice(-7)} · {st.label}
                            </a>
                          );
                        }) : (
                          <span className="text-[10px] text-[#9ca3af]">-</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-[#9ca3af]">{user.last_role === "assistant" ? "Bot:" : "客人:"}</span>
                        <span className="text-sm text-[#374151]">{truncate(user.last_message, 40)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <span className="text-xs font-mono text-[#6b7280]">{formatTokens(user.tokens_used)}</span>
                    </TableCell>
                    <TableCell><span className="text-xs text-[#6b7280]">{formatTime(user.last_message_at)}</span></TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant={user.status === "human" ? "default" : "outline"}
                        disabled={togglingId === user.line_user_id}
                        onClick={(e) => toggleStatus(user.line_user_id, e)}
                        className="text-xs"
                      >
                        {togglingId === user.line_user_id ? "..." : user.status === "human" ? "切回 AI" : "切真人"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Right: Notes panel */}
      {selectedUser && (
        <div className="flex flex-col w-full lg:w-[50%] rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[#e5e7eb] px-4 py-3">
            <div className="flex items-center gap-3">
              <button onClick={closeNotes} className="lg:hidden rounded-md p-1 text-[#6b7280] hover:bg-[#f3f4f6]">
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div>
                <div className="text-sm font-semibold text-[#111827]">{displayName(selectedUser)}</div>
                <Badge variant={selectedUser.status === "human" ? "destructive" : "default"} className="text-[10px]">
                  {selectedUser.status === "human" ? "真人模式" : "AI 模式"}
                </Badge>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={selectedUser.status === "human" ? "default" : "outline"}
                disabled={togglingId === selectedUser.line_user_id}
                onClick={(e) => toggleStatus(selectedUser.line_user_id, e)}
                className="text-xs"
              >
                {togglingId === selectedUser.line_user_id ? "..." : selectedUser.status === "human" ? "切回 AI" : "切真人"}
              </Button>
              <button onClick={closeNotes} className="hidden lg:block rounded-md p-1 text-[#6b7280] hover:bg-[#f3f4f6]">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Add note */}
          <div className="border-b border-[#e5e7eb] p-4">
            <p className="text-xs font-medium text-[#6b7280] mb-2 flex items-center gap-1.5">
              <StickyNote className="h-3.5 w-3.5" />
              客人備註（AI 回覆時會參考）
            </p>
            <form onSubmit={(e) => { e.preventDefault(); addNote(); }} className="flex gap-2">
              <textarea
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="例：VIP 客人，報價打 9 折 / 已確認 4/15 行程..."
                className="flex-1 rounded-lg border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2 text-sm text-[#111827] placeholder:text-[#9ca3af] focus:border-[#74a2b4] focus:outline-none focus:ring-1 focus:ring-[#74a2b4] resize-none"
                rows={2}
                disabled={saving}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    addNote();
                  }
                }}
              />
              <Button
                type="submit"
                size="sm"
                disabled={!noteInput.trim() || saving}
                className="h-auto shrink-0 bg-[#74a2b4] hover:bg-[#5d8a9c]"
              >
                <Plus className="h-4 w-4 mr-1" />
                新增
              </Button>
            </form>
          </div>

          {/* Notes list */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {notesLoading ? (
              <div className="text-center text-sm text-[#9ca3af] py-8">載入中...</div>
            ) : notes.length === 0 ? (
              <div className="text-center text-sm text-[#9ca3af] py-8">尚無備註</div>
            ) : (
              notes.map((note) => (
                <div key={note.id} className="group rounded-lg border border-[#e5e7eb] bg-[#fefce8] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm text-[#111827] whitespace-pre-wrap break-words flex-1">{note.content}</p>
                    <button
                      onClick={() => deleteNote(note.id)}
                      className="shrink-0 rounded p-1 text-[#9ca3af] opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-50 hover:text-red-500"
                      title="刪除備註"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="text-[10px] text-[#9ca3af] mt-1.5">
                    {note.created_by} - {formatNoteTime(note.created_at)}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
