"use client";

import { useState, useRef, useEffect } from "react";
import { DayPicker } from "react-day-picker";
import { format, parseISO } from "date-fns";
import { CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";

interface DatePickerProps {
  value: string; // YYYY-MM-DD
  onChange: (value: string) => void;
  placeholder?: string;
  // 沒選值時, 日曆預設打開的月份 (YYYY-MM-DD)。起訖日配對時把起始日傳進來,
  // 結束日的日曆就會跳到同月份, 不會停在今天。
  defaultMonth?: string;
}

export function DatePicker({ value, onChange, placeholder = "Select date", defaultMonth }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const selected = value ? parseISO(value) : undefined;

  return (
    <div ref={ref} className="relative">
      <button
        suppressHydrationWarning
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 w-full items-center gap-2 rounded-lg border border-input bg-transparent px-3 text-sm text-left hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
      >
        <CalendarIcon className="h-4 w-4 text-muted-foreground shrink-0" />
        <span className={value ? "text-foreground" : "text-muted-foreground"}>
          {value ? format(parseISO(value), "MMM d, yyyy") : placeholder}
        </span>
      </button>
      {open && (
        <div className="absolute top-full left-0 z-50 mt-1 rounded-xl border border-[#e5e7eb] bg-white p-3 shadow-lg">
          <DayPicker
            mode="single"
            selected={selected}
            defaultMonth={selected ?? (defaultMonth ? parseISO(defaultMonth) : new Date())}
            onSelect={(date) => {
              if (date) {
                onChange(format(date, "yyyy-MM-dd"));
                setOpen(false);
              }
            }}
            weekStartsOn={1}
            classNames={{
              root: "text-sm",
              months: "flex flex-col",
              month: "space-y-3",
              month_caption: "flex items-center justify-between px-1 py-1",
              caption_label: "text-sm font-semibold text-[#111827]",
              nav: "flex items-center gap-1",
              button_previous: "flex h-7 w-7 items-center justify-center rounded-md border border-[#e5e7eb] hover:bg-[#f3f4f6] transition-colors",
              button_next: "flex h-7 w-7 items-center justify-center rounded-md border border-[#e5e7eb] hover:bg-[#f3f4f6] transition-colors",
              weeks: "space-y-1",
              weekdays: "flex w-full",
              weekday: "flex flex-1 h-8 items-center justify-center text-xs font-medium text-[#9ca3af]",
              week: "flex w-full",
              day: "flex flex-1 h-8 items-center justify-center",
              day_button: "flex h-8 w-8 items-center justify-center rounded-lg text-sm transition-colors hover:bg-[#74a2b4]/10 hover:text-[#74a2b4] focus-visible:outline-none",
              selected: "[&>button]:bg-[#74a2b4] [&>button]:text-white [&>button]:hover:bg-[#628d9e]",
              today: "[&>button]:font-bold [&>button]:text-[#74a2b4]",
              outside: "opacity-40",
              disabled: "opacity-30 cursor-not-allowed",
            }}
            components={{
              Chevron: ({ orientation }) =>
                orientation === "left"
                  ? <ChevronLeft className="h-3.5 w-3.5" />
                  : <ChevronRight className="h-3.5 w-3.5" />,
            }}
          />
        </div>
      )}
    </div>
  );
}
