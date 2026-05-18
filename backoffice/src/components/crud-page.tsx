"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { Trash2, Pencil, Search, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => React.ReactNode;
}

interface CrudPageProps<T extends { id: string }> {
  title: string;
  table: string;
  select?: string;
  columns: Column<T>[];
  renderForm: (
    data: Partial<T>,
    onChange: (field: string, value: any) => void
  ) => React.ReactNode;
  defaultValues?: Partial<T>;
  orderBy?: { column: string; ascending?: boolean } | { column: string; ascending?: boolean }[];
  // 權限 gate, 預設都能 (向後相容)。沒權限時對應的按鈕會藏起來
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  // 搜尋: 預設關掉, 帶 string[] 開啟並指定要搜哪些欄位 (key 同 columns); 帶 true 用 columns.key
  searchFields?: (keyof T | string)[] | true;
  searchPlaceholder?: string;
}

export function CrudPage<T extends { id: string; active?: boolean }>({
  title,
  table,
  select = "*",
  columns,
  renderForm,
  defaultValues = {},
  orderBy = { column: "created_at", ascending: false },
  canCreate = true,
  canEdit = true,
  canDelete = true,
  searchFields,
  searchPlaceholder,
}: CrudPageProps<T>) {
  const supabase = createClient();
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<T> | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<T | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const orderByArr = Array.isArray(orderBy) ? orderBy : [orderBy];

  // 搜尋啟用條件: searchFields 有指定就開. 預設不開避免影響沒搜尋需求的頁面 layout.
  const searchEnabled = !!searchFields;
  const effectiveSearchFields = useMemo<string[]>(() => {
    if (searchFields === true) return columns.map((c) => c.key);
    if (Array.isArray(searchFields)) return searchFields.map(String);
    return [];
  }, [searchFields, columns]);

  const filteredRows = useMemo(() => {
    if (!searchEnabled) return rows;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      effectiveSearchFields.some((field) => {
        const val = (row as Record<string, unknown>)[field];
        if (val == null) return false;
        return String(val).toLowerCase().includes(q);
      })
    );
  }, [rows, searchEnabled, searchQuery, effectiveSearchFields]);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    let query = supabase.from(table).select(select);
    for (const o of orderByArr) {
      query = query.order(o.column, { ascending: o.ascending ?? false });
    }
    const { data, error } = await query;
    if (error) {
      toast.error("Failed to load data");
      console.error(error);
    } else {
      setRows((data as unknown as T[]) || []);
    }
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, select]);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  function openNew() {
    setEditing({ ...defaultValues } as Partial<T>);
    setDialogOpen(true);
  }

  function openEdit(row: T) {
    setEditing({ ...row });
    setDialogOpen(true);
  }

  function handleChange(field: string, value: any) {
    setEditing((prev) => (prev ? { ...prev, [field]: value } : prev));
  }

  async function handleSave() {
    if (!editing) return;
    setSaving(true);

    const { id, ...payload } = editing as any;
    // Remove any joined/nested objects
    const cleanPayload = Object.fromEntries(
      Object.entries(payload).filter(
        ([, v]) => v === null || typeof v !== "object" || v instanceof Date
      )
    );

    let error;
    if (id) {
      ({ error } = await supabase.from(table).update(cleanPayload).eq("id", id));
    } else {
      ({ error } = await supabase.from(table).insert(cleanPayload));
    }

    if (error) {
      toast.error(error.message);
    } else {
      toast.success(id ? "Updated" : "Created");
      setDialogOpen(false);
      setEditing(null);
      fetchRows();
    }
    setSaving(false);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from(table).delete().eq("id", deleteTarget.id);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Deleted");
      setDeleteTarget(null);
      fetchRows();
    }
    setDeleting(false);
  }

  async function handleToggleActive(row: T) {
    const { error } = await supabase
      .from(table)
      .update({ active: !row.active })
      .eq("id", row.id);
    if (error) {
      toast.error(error.message);
    } else {
      fetchRows();
    }
  }

  const hasQuery = searchEnabled && searchQuery.trim().length > 0;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-[#111827]">{title}</h1>
        <div className="flex items-center gap-2">
          {searchEnabled && (
            <div className="relative w-72 md:w-96">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9ca3af]" />
              <Input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={searchPlaceholder ?? `Search ${title.toLowerCase()}...`}
                className="pl-9 pr-8"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#9ca3af] hover:bg-[#f3f4f6] hover:text-[#6b7280]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
          {canCreate && (
            <button
              onClick={openNew}
              className="rounded-lg bg-[#74a2b4] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#628d9e]"
            >
              + Add New
            </button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-sm shadow-black/[0.03]">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((col) => (
                <TableHead key={col.key}>{col.label}</TableHead>
              ))}
              <TableHead className="w-[120px]">Status</TableHead>
              <TableHead className="w-[80px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length + 2}
                  className="text-center text-muted-foreground"
                >
                  Loading...
                </TableCell>
              </TableRow>
            ) : filteredRows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length + 2}
                  className="text-center text-muted-foreground"
                >
                  {hasQuery
                    ? `No matches for "${searchQuery}"`
                    : "No records found"}
                </TableCell>
              </TableRow>
            ) : (
              filteredRows.map((row) => (
                <TableRow key={row.id}>
                  {columns.map((col) => (
                    <TableCell key={col.key}>
                      {col.render
                        ? col.render(row)
                        : String((row as any)[col.key] ?? "")}
                    </TableCell>
                  ))}
                  <TableCell>
                    {"active" in row && (
                      <Badge
                        variant={row.active ? "default" : "secondary"}
                        className="cursor-pointer"
                        onClick={() => handleToggleActive(row)}
                      >
                        {row.active ? "Active" : "Inactive"}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(row)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-red-400 hover:text-red-600 hover:bg-red-50"
                          onClick={() => setDeleteTarget(row)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] flex flex-col gap-0 p-0">
          <DialogHeader className="px-6 pt-6 pb-2 shrink-0">
            <DialogTitle>
              {(editing as any)?.id ? `Edit ${title}` : `New ${title}`}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-6 py-2">
            {editing && renderForm(editing, handleChange)}
          </div>
          <DialogFooter className="px-6 pb-6 pt-3 border-t shrink-0">
            <Button
              variant="outline"
              onClick={() => setDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {title}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">This action cannot be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
