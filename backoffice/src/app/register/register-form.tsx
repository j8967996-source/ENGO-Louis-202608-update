"use client";

import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { AlertTriangle, CheckCircle2, Phone, User, Download, Send } from "lucide-react";
import { DEFAULT_CONFIG, mergeConfig, type FormConfig } from "./form-config";

type Lang = "zh" | "en";
const STR = {
  zh: {
    title: "深深愛上愛妮島 ElnidoGo 線上報名表",
    subtitle: "填好基本資料與健康問卷,客服會跟您確認行程。標 * 為必填。",
    contact: "聯絡資訊", repName: "代表人姓名 (英文,與護照同名)", repNamePh: "如護照英文名",
    lineName: "LINE 聯絡名字", lineNamePh: "你的 LINE 名稱",
    prefDate: "預計出發日", tourNote: "想去的團型 / 天數 / 備註",
    traveler: "旅客", remove: "刪除",
    nameZh: "中文姓名", nameEn: "英文姓名 (同護照)", nameEnPh: "如護照拼音",
    birthday: "生日", gender: "性別", male: "男", female: "女",
    canSwim: "會游泳嗎?", yes: "會", no: "不會",
    healthTitle: "健康告知 — 本人患有下列健康狀況(請勾選,可複選)",
    pregnancy: "懷孕", weeks: "週數", none: "無上述狀況",
    allergy: "過敏(食物 / 藥物 / 動物)", other: "其他", blank: "無則免填",
    addTraveler: "+ 再加一位旅客",
    consentTitle: "⚠ 您有勾選健康狀況,需簽署「健康同意書」",
    consentDesc: "請下載並簽名後,用 LINE 傳回給客服,我們收到才算完成報名。",
    consentDownload: "下載健康同意書",
    declaration: "我已閱讀風險告知,並主動告知所有健康狀況。如未告知,相關風險由本人承擔。",
    submit: "送出報名表", submitting: "送出中…",
    doneTitle: "已送出,謝謝!", doneDesc: "我們的客服會盡快跟您確認行程與報名細節",
    errRep: "請填代表人姓名與 LINE 聯絡名字", errDecl: "請勾選最後的聲明確認後再送出",
    eNameZh: "請填中文姓名", eNameEn: "請填英文姓名", eBirthday: "請填生日", eGender: "請選性別",
    eSwim: "請選「會不會游泳」", eHealth: "健康狀況請勾選(沒有的話勾「無上述狀況」)",
  },
  en: {
    title: "ElnidoGo Online Registration",
    subtitle: "Fill in the details and health form; our team will confirm your trip. * required.",
    contact: "Contact Info", repName: "Representative name (English, same as passport)", repNamePh: "As in passport",
    lineName: "LINE name", lineNamePh: "Your LINE name",
    prefDate: "Preferred date", tourNote: "Tour / days / notes",
    traveler: "Traveler", remove: "Remove",
    nameZh: "Chinese name", nameEn: "English name (as passport)", nameEnPh: "As in passport",
    birthday: "Birthday", gender: "Gender", male: "Male", female: "Female",
    canSwim: "Can you swim?", yes: "Yes", no: "No",
    healthTitle: "Health declaration — I disclose the following condition(s) (check all that apply)",
    pregnancy: "Pregnancy", weeks: "weeks", none: "None of the above",
    allergy: "Allergy (food / medication / animal)", other: "Other", blank: "Leave blank if none",
    addTraveler: "+ Add another traveler",
    consentTitle: "⚠ You disclosed a health condition — a signed Health Consent Form is required",
    consentDesc: "Please download, sign, and send it back to us via LINE. Registration is complete once we receive it.",
    consentDownload: "Download consent form",
    declaration: "I have read the risk disclosure and have proactively declared all my health conditions. If any condition is not disclosed, I bear the associated risks.",
    submit: "Submit registration", submitting: "Submitting…",
    doneTitle: "Submitted — thank you!", doneDesc: "Our team will confirm your trip and details shortly.",
    errRep: "Please enter representative name and LINE name", errDecl: "Please tick the declaration before submitting",
    eNameZh: "Chinese name required", eNameEn: "English name required", eBirthday: "Birthday required", eGender: "Gender required",
    eSwim: "Please choose whether you can swim", eHealth: "Please tick a health condition (or tick None of the above)",
  },
} as const;

interface Traveler {
  name_zh: string; name_en: string; birthday: string; gender: string;
  can_swim: string; conditions: string[]; pregnant: boolean; pregnancy_weeks: string; none: boolean; allergy: string; other: string;
}
const emptyTraveler = (): Traveler => ({
  name_zh: "", name_en: "", birthday: "", gender: "",
  can_swim: "", conditions: [], pregnant: false, pregnancy_weeks: "", none: false, allergy: "", other: "",
});

export function RegisterForm() {
  const supabase = createClient();
  const [lang, setLang] = useState<Lang>("zh");
  const s = STR[lang];
  // 可編輯設定 (標題/說明/聲明/健康狀況選項) — 從 DB 讀, 沒設則用預設
  const [cfg, setCfg] = useState<FormConfig>(DEFAULT_CONFIG);
  useEffect(() => {
    supabase.from("registration_form_config").select("config").eq("id", 1).maybeSingle()
      .then(({ data }) => { if (data?.config) setCfg(mergeConfig(data.config as Partial<FormConfig>)); });
  }, [supabase]);
  const [rep, setRep] = useState({ rep_name: "", rep_contact: "", preferred_date: "", tour_note: "" });
  const [travelers, setTravelers] = useState<Traveler[]>([emptyTraveler()]);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const [declaration, setDeclaration] = useState(false);
  const needConsent = travelers.some((t) => t.conditions.length > 0 || t.pregnant);

  function setT(i: number, patch: Partial<Traveler>) {
    setTravelers((prev) => prev.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));
  }
  function toggleCond(i: number, c: string) {
    setTravelers((prev) =>
      prev.map((t, idx) => {
        if (idx !== i) return t;
        const conditions = t.conditions.includes(c) ? t.conditions.filter((x) => x !== c) : [...t.conditions, c];
        return { ...t, conditions, none: conditions.length ? false : t.none };
      }),
    );
  }

  async function submit() {
    setErr("");
    if (!rep.rep_name.trim() || !rep.rep_contact.trim()) { setErr(s.errRep); return; }
    for (let n = 0; n < travelers.length; n++) {
      const t = travelers[n];
      const who = `${s.traveler} ${n + 1}`;
      if (lang === "zh" && !t.name_zh.trim()) { setErr(`${who}: ${s.eNameZh}`); return; }
      if (!t.name_en.trim()) { setErr(`${who}: ${s.eNameEn}`); return; }
      if (!t.birthday) { setErr(`${who}: ${s.eBirthday}`); return; }
      if (!t.gender) { setErr(`${who}: ${s.eGender}`); return; }
      if (!t.can_swim) { setErr(`${who}: ${s.eSwim}`); return; }
      if (t.conditions.length === 0 && !t.pregnant && !t.none) { setErr(`${who}: ${s.eHealth}`); return; }
    }
    if (!declaration) { setErr(s.errDecl); return; }
    setSaving(true);
    const { error } = await supabase.from("registrations").insert({
      rep_name: rep.rep_name.trim(),
      rep_contact: rep.rep_contact.trim(),
      preferred_date: rep.preferred_date || null,
      tour_note: rep.tour_note.trim() || null,
      travelers,
      declaration_agreed: true,
    });
    if (error) { setErr(`${lang === "zh" ? "送出失敗" : "Failed"}: ${error.message}`); setSaving(false); return; }
    setDone(true);
    setSaving(false);
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-gray-100 bg-white p-6 text-center shadow-sm">
        <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
        <h2 className="mt-2 text-lg font-bold">{s.doneTitle}</h2>
        <p className="mt-1 text-sm text-gray-500">{s.doneDesc}</p>
      </div>
    );
  }

  const label = "block text-sm font-medium text-gray-700";
  const input = "mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm outline-none focus:border-[#74a2b4]";
  const req = <span className="text-rose-500"> *</span>;

  return (
    <div className="space-y-5">
      {/* 語言切換 */}
      <div className="flex justify-end gap-1">
        {(["zh", "en"] as Lang[]).map((l) => (
          <button key={l} type="button" onClick={() => setLang(l)}
            className={`rounded-md border px-3 py-1 text-xs ${lang === l ? "border-[#74a2b4] bg-[#74a2b4] text-white" : "border-gray-300 bg-white text-gray-600"}`}>
            {l === "zh" ? "中文" : "English"}
          </button>
        ))}
      </div>

      <div className="rounded-2xl bg-gradient-to-br from-[#74a2b4] to-[#5b8ba0] px-5 py-6 text-white shadow-sm">
        <h1 className="text-2xl font-bold leading-snug">{cfg.title[lang]}</h1>
        <p className="mt-1.5 text-sm text-white/85">{cfg.subtitle[lang]}</p>
      </div>

      {/* 聯絡資訊 */}
      <section className="space-y-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0e7490]"><Phone className="h-4 w-4 text-[#74a2b4]" />{s.contact}</div>
        <div>
          <label className={label}>{s.repName}{req}</label>
          <input className={input} value={rep.rep_name} placeholder={s.repNamePh}
            onChange={(e) => setRep({ ...rep, rep_name: e.target.value.replace(/[^A-Za-z .'-]/g, "") })} />
        </div>
        <div>
          <label className={label}>{s.lineName}{req}</label>
          <input className={input} value={rep.rep_contact} placeholder={s.lineNamePh}
            onChange={(e) => setRep({ ...rep, rep_contact: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>{s.prefDate}</label>
            <input type="date" className={input} value={rep.preferred_date} onChange={(e) => setRep({ ...rep, preferred_date: e.target.value })} />
          </div>
        </div>
        <div>
          <label className={label}>{s.tourNote}</label>
          <textarea className={input} rows={2} value={rep.tour_note} onChange={(e) => setRep({ ...rep, tour_note: e.target.value })} />
        </div>
      </section>

      {/* 風險告知 (放在聯絡資訊下) */}
      <section className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm">
        <div className="mb-1.5 flex items-center gap-2 font-semibold text-amber-900">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          {lang === "zh" ? "風險告知" : "Risk Disclosure"}
        </div>
        <p className="leading-relaxed text-amber-800">{cfg.riskDisclosure[lang]}</p>
      </section>

      {/* 旅客 */}
      {travelers.map((t, i) => (
        <section key={i} className="space-y-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0e7490]"><User className="h-4 w-4 text-[#74a2b4]" />{s.traveler} {i + 1}</div>
            {travelers.length > 1 && (
              <button type="button" onClick={() => setTravelers((p) => p.filter((_, idx) => idx !== i))} className="text-xs text-red-500 hover:underline">{s.remove}</button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {lang === "zh" && (
              <div>
                <label className={label}>{s.nameZh}{req}</label>
                <input className={input} value={t.name_zh} onChange={(e) => setT(i, { name_zh: e.target.value })} />
              </div>
            )}
            <div>
              <label className={label}>{s.nameEn}{req}</label>
              <input className={input} value={t.name_en} onChange={(e) => setT(i, { name_en: e.target.value })} placeholder={s.nameEnPh} />
            </div>
            <div>
              <label className={label}>{s.birthday}{req}</label>
              <input type="date" className={input} value={t.birthday} onChange={(e) => setT(i, { birthday: e.target.value })} />
            </div>
            <div>
              <label className={label}>{s.gender}{req}</label>
              <select className={input} value={t.gender} onChange={(e) => setT(i, { gender: e.target.value })}>
                <option value="">—</option>
                <option value="M">{s.male}</option>
                <option value="F">{s.female}</option>
              </select>
            </div>
          </div>

          {/* 健康告知 */}
          <div className="rounded-lg bg-amber-50/60 p-3 space-y-3">
            <div>
              <span className={label}>{s.canSwim}{req}</span>
              <div className="mt-1 flex gap-2">
                {[s.yes, s.no].map((v) => {
                  const val = v === s.yes ? "會" : "不會"; // 存 DB 統一用中文值
                  return (
                    <button key={v} type="button" onClick={() => setT(i, { can_swim: val })}
                      className={`rounded-md border px-3 py-1 text-sm ${t.can_swim === val ? "border-[#74a2b4] bg-[#74a2b4] text-white" : "border-gray-300 bg-white"}`}>{v}</button>
                  );
                })}
              </div>
            </div>

            <div className="text-xs font-semibold text-amber-800">{s.healthTitle}{req}</div>

            <div className="space-y-1.5">
              {cfg.conditions.map((c) => (
                <label key={c.key} className="flex items-start gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={t.conditions.includes(c.key)} onChange={() => toggleCond(i, c.key)} className="mt-0.5 h-4 w-4" />
                  <span>{c[lang]}</span>
                </label>
              ))}
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={t.pregnant} onChange={(e) => setT(i, { pregnant: e.target.checked, none: e.target.checked ? false : t.none, pregnancy_weeks: e.target.checked ? t.pregnancy_weeks : "" })} className="h-4 w-4" />
                <span>{s.pregnancy}</span>
                {t.pregnant && (
                  <input className="ml-1 w-24 rounded border border-gray-300 px-2 py-0.5 text-sm" placeholder={s.weeks}
                    value={t.pregnancy_weeks} onChange={(e) => setT(i, { pregnancy_weeks: e.target.value })} />
                )}
              </label>
              <label className="flex items-center gap-2 text-sm font-medium text-gray-800">
                <input type="checkbox" checked={t.none}
                  onChange={(e) => setT(i, e.target.checked ? { none: true, conditions: [], pregnant: false, pregnancy_weeks: "" } : { none: false })}
                  className="h-4 w-4" />
                <span>{s.none}</span>
              </label>
            </div>

            <div>
              <label className={label}>{s.allergy}</label>
              <input className={input} value={t.allergy} onChange={(e) => setT(i, { allergy: e.target.value })} placeholder={s.blank} />
            </div>
            <div>
              <label className={label}>{s.other}</label>
              <input className={input} value={t.other} onChange={(e) => setT(i, { other: e.target.value })} placeholder={s.blank} />
            </div>
          </div>
        </section>
      ))}

      <button type="button" onClick={() => setTravelers((p) => [...p, emptyTraveler()])}
        className="w-full rounded-md border border-dashed border-[#74a2b4] py-2 text-sm font-medium text-[#0e7490]">
        {s.addTraveler}
      </button>

      {needConsent && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
          <div className="flex items-center gap-2 font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-600" />{cfg.consentTitle[lang]}
          </div>
          <p className="mt-1 text-amber-800">{cfg.consentDesc[lang]}</p>
          <a href="/health-consent.docx" download="ElnidoGo_健康狀況同意書.docx"
            className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white">
            <Download className="h-3.5 w-3.5" />{s.consentDownload}
          </a>
        </div>
      )}

      <label className="flex items-start gap-2 rounded-md border bg-white p-3 text-sm text-gray-700">
        <input type="checkbox" checked={declaration} onChange={(e) => setDeclaration(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{cfg.declaration[lang]}</span>
      </label>

      {err && <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}

      <button type="button" onClick={submit} disabled={saving}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#74a2b4] py-3.5 text-base font-semibold text-white shadow-sm transition-colors hover:bg-[#5b8ba0] disabled:opacity-50">
        {!saving && <Send className="h-4 w-4" />}{saving ? s.submitting : s.submit}
      </button>
    </div>
  );
}
