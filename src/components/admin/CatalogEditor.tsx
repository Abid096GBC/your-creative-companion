import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fileToCompressedDataUrl } from "@/lib/image-compress";
import { supabase } from "@/integrations/supabase/client";
import {
  adminCreateHeroUpload,
  adminDeleteCatalog,
  adminListCatalog,
  adminSaveCatalog,
  adminSignHeroMedia,
  type CatalogTable,
} from "@/lib/catalog.functions";

type Field = { key: string; label: string; type: "text" | "number" | "textarea" | "bool" | "image" };
type Row = Record<string, unknown>;

export const CATALOG_CONFIG: Record<CatalogTable, { title: string; fields: Field[]; summary: (r: Row) => string }> = {
  doctors: {
    title: "ডাক্তার",
    summary: (r) => `${r["specialty"]} • ৳${r["consultation_fee"]} • ★${r["rating"]}`,
    fields: [
      { key: "name", label: "নাম", type: "text" },
      { key: "name_en", label: "Name (EN)", type: "text" },
      { key: "specialty", label: "স্পেশালিটি (medicine, cardiology, neurology, pediatrics, gynecology, orthopedics, dermatology, ent)", type: "text" },
      { key: "degrees", label: "ডিগ্রি", type: "text" },
      { key: "chamber_address", label: "চেম্বার ঠিকানা", type: "text" },
      { key: "consultation_fee", label: "ফি (৳)", type: "number" },
      { key: "rating", label: "রেটিং", type: "number" },
      { key: "available_slots", label: "সময়সূচি", type: "text" },
      { key: "photo_url", label: "ছবি", type: "image" },
      { key: "active", label: "সক্রিয়", type: "bool" },
    ],
  },
  lab_tests: {
    title: "ল্যাব টেস্ট",
    summary: (r) => `৳${r["price"]} • ${r["partner"]}`,
    fields: [
      { key: "name", label: "টেস্টের নাম", type: "text" },
      { key: "name_en", label: "Name (EN)", type: "text" },
      { key: "price", label: "দাম (৳)", type: "number" },
      { key: "partner", label: "ডায়াগনস্টিক পার্টনার", type: "text" },
      { key: "instructions", label: "রোগীর নির্দেশনা", type: "textarea" },
      { key: "active", label: "সক্রিয়", type: "bool" },
    ],
  },
  hero_banners: {
    title: "হিরো ব্যানার",
    summary: (r) => `${r["discount_text"]} • ক্রম ${r["sort_order"]}`,
    fields: [
      { key: "title", label: "প্রোমো টাইটেল", type: "text" },
      { key: "subtitle", label: "সাবটাইটেল", type: "text" },
      { key: "discount_text", label: "ছাড়ের লেখা", type: "text" },
      { key: "link_url", label: "লিংক (যেমন /booking/nursing)", type: "text" },
      { key: "sort_order", label: "ক্রম", type: "number" },
      { key: "image_url", label: "ব্যানার ছবি / ভিডিও", type: "image" },
      { key: "active", label: "সক্রিয়", type: "bool" },
    ],
  },
  quiz_questions: {
    title: "কুইজ প্রশ্ন (Quiz Manager)",
    summary: (r) => `${r["category"]} • সঠিক: ${String(r["correct"]).toUpperCase()} • +${r["reward"]} / -${r["penalty"]}`,
    fields: [
      { key: "question", label: "প্রশ্ন", type: "textarea" },
      { key: "option_a", label: "অপশন A", type: "text" },
      { key: "option_b", label: "অপশন B", type: "text" },
      { key: "option_c", label: "অপশন C", type: "text" },
      { key: "option_d", label: "অপশন D", type: "text" },
      { key: "correct", label: "সঠিক উত্তর (a / b / c / d)", type: "text" },
      { key: "reward", label: "পুরস্কার পয়েন্ট (Shushrusha Cash)", type: "number" },
      { key: "penalty", label: "নেগেটিভ মার্ক পয়েন্ট", type: "number" },
      { key: "category", label: "ক্যাটাগরি (Medical Admission / BCS Health)", type: "text" },
      { key: "active", label: "সক্রিয়", type: "bool" },
    ],
  },
  nurse_notices: {
    title: "নার্স নোটিশ (Case Updates & News)",
    summary: (r) => new Date(String(r["created_at"] ?? Date.now())).toLocaleDateString("bn-BD"),
    fields: [
      { key: "title", label: "শিরোনাম", type: "text" },
      { key: "body", label: "বিস্তারিত", type: "textarea" },
    ],
  },
  services: {
    title: "সার্ভিস ও চার্জ",
    summary: (r) => `${r["service_key"]} • ৳${r["price"]}`,
    fields: [
      { key: "service_key", label: "কী (injection, dressing, saline, vitals, nebulizer, suturing, postop, elderly, physio)", type: "text" },
      { key: "name", label: "নাম", type: "text" },
      { key: "name_en", label: "Name (EN)", type: "text" },
      { key: "description", label: "বিবরণ", type: "text" },
      { key: "price", label: "চার্জ (৳)", type: "number" },
      { key: "active", label: "সক্রিয়", type: "bool" },
    ],
  },
};

export function CatalogEditor({ password, table }: { password: string; table: CatalogTable }) {
  const cfg = CATALOG_CONFIG[table];
  const list = useServerFn(adminListCatalog);
  const save = useServerFn(adminSaveCatalog);
  const del = useServerFn(adminDeleteCatalog);
  const createHeroUpload = useServerFn(adminCreateHeroUpload);
  const signHeroMedia = useServerFn(adminSignHeroMedia);
  const [rows, setRows] = useState<Row[]>([]);
  const [edit, setEdit] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const mediaValue = edit?.["image_url"];

  useEffect(() => {
    let cancelled = false;
    setPreviewUrl(null);
    const value = typeof mediaValue === "string" ? mediaValue : "";
    if (!value) return () => { cancelled = true; };
    if (table !== "hero_banners" || !value.startsWith("storage://hero-ad-media/")) {
      setPreviewUrl(value);
      return () => { cancelled = true; };
    }
    const path = value.slice("storage://hero-ad-media/".length).replace(/^(image|video)\//, "");
    void signHeroMedia({ data: { password, path } })
      .then(({ url }) => {
        if (!cancelled) setPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPreviewUrl(null);
      });
    return () => { cancelled = true; };
  }, [mediaValue, password, signHeroMedia, table]);

  async function load() {
    setRows((await list({ data: { password, table } })) as Row[]);
  }
  useEffect(() => {
    setEdit(null);
    void load().catch(() => toast.error("লোড করা যায়নি"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);

  function blank(): Row {
    return Object.fromEntries(cfg.fields.map((f) => [f.key, f.type === "bool" ? true : f.type === "number" ? 0 : ""]));
  }

  async function submit() {
    if (!edit) return;
    setBusy(true);
    const row: Record<string, string | number | boolean | null> = {};
    for (const f of cfg.fields) {
      const v = edit[f.key];
      row[f.key] = f.type === "number" ? Number(v ?? 0) : f.type === "bool" ? Boolean(v) : v === "" || v == null ? (f.type === "image" || f.key === "link_url" ? null : "") : String(v);
    }
    try {
      await save({ data: { password, table, ...(edit["id"] ? { id: String(edit["id"]) } : {}), row } });
      toast.success("সেভ হয়েছে");
      setEdit(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "সেভ করা যায়নি");
    } finally {
      setBusy(false);
    }
  }

  async function move(i: number, dir: -1 | 1) {
    const next = [...rows];
    const [r] = next.splice(i, 1);
    if (!r) return;
    next.splice(i + dir, 0, r);
    setRows(next);
    await Promise.all(
      next.map((row, idx) => save({ data: { password, table, id: String(row["id"]), row: { sort_order: idx } } })),
    );
    toast.success("ক্রম আপডেট হয়েছে");
  }

  async function remove(id: string) {
    if (!confirm("মুছে ফেলবেন?")) return;
    await del({ data: { password, table, id } });
    await load();
  }

  return (
    <div className="card-elevated space-y-4 p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-foreground">{cfg.title} ({rows.length})</h2>
        <Button size="sm" variant="hero" onClick={() => setEdit(blank())}>
          <Plus /> নতুন যোগ
        </Button>
      </div>

      {edit && (
        <div className="grid gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:grid-cols-2">
          {cfg.fields.map((f) => (
            <div key={f.key} className={`space-y-1 ${f.type === "textarea" || f.type === "image" ? "sm:col-span-2" : ""}`}>
              <Label className="text-xs">{f.label}</Label>
              {f.type === "textarea" ? (
                <Textarea value={String(edit[f.key] ?? "")} onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })} />
              ) : f.type === "bool" ? (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5" checked={Boolean(edit[f.key])} onChange={(e) => setEdit({ ...edit, [f.key]: e.target.checked })} />
                  চালু
                </label>
              ) : f.type === "image" ? (
                <div className="flex flex-wrap items-center gap-3">
                  {previewUrl && (table === "hero_banners" && (String(mediaValue ?? "").startsWith("storage://hero-ad-media/video/") || /\.(mp4|webm|mov)(?:$|[?#])/i.test(String(mediaValue ?? ""))) || /^data:video\//i.test(String(mediaValue ?? ""))) ? (
                    <video src={previewUrl} className="max-h-44 max-w-full rounded-lg bg-background object-contain" controls playsInline />
                  ) : previewUrl ? (
                    <img src={previewUrl} alt="" className="max-h-44 max-w-full rounded-lg object-contain" />
                  ) : null}
                  <Input
                    placeholder={table === "hero_banners" ? "ছবি / ভিডিওর লিংক (https://...)" : "ছবির লিংক (https://...)"}
                    className="min-w-0 flex-1"
                    value={String(edit[f.key] ?? "").startsWith("data:") || String(edit[f.key] ?? "").startsWith("storage://hero-ad-media/") ? "" : String(edit[f.key] ?? "")}
                    onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })}
                  />
                  <Input
                    type="file"
                    accept={table === "hero_banners" ? "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" : "image/*"}
                    disabled={mediaBusy}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (table !== "hero_banners") {
                        setEdit({ ...edit, [f.key]: await fileToCompressedDataUrl(file) });
                        return;
                      }
                      if (file.size > 50 * 1024 * 1024) {
                        toast.error("ফাইলের আকার ৫০ MB-এর মধ্যে হতে হবে");
                        return;
                      }
                      setMediaBusy(true);
                      try {
                        const signed = await createHeroUpload({
                          data: { password, fileName: file.name, contentType: file.type as "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "video/mp4" | "video/webm" | "video/quicktime", fileSize: file.size },
                        });
                        const { error } = await supabase.storage
                          .from("hero-ad-media")
                          .uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type, upsert: false });
                        if (error) throw error;
                        const mediaKind = file.type.startsWith("video/") ? "video" : "image";
                        setEdit((current) => current ? { ...current, [f.key]: `storage://hero-ad-media/${mediaKind}/${signed.path}` } : current);
                        toast.success("ব্যানার ফাইল আপলোড হয়েছে");
                      } catch (error) {
                        toast.error(error instanceof Error ? error.message : "ফাইল আপলোড করা যায়নি");
                      } finally {
                        setMediaBusy(false);
                        e.target.value = "";
                      }
                    }}
                  />
                </div>
              ) : (
                <Input
                  type={f.type === "number" ? "number" : "text"}
                  value={String(edit[f.key] ?? "")}
                  onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })}
                />
              )}
            </div>
          ))}
          <div className="flex gap-2 sm:col-span-2">
            <Button variant="hero" disabled={busy || mediaBusy} onClick={() => void submit()}>
              {(busy || mediaBusy) && <Loader2 className="animate-spin" />} {mediaBusy ? "আপলোড হচ্ছে" : "সেভ করুন"}
            </Button>
            <Button variant="outline" onClick={() => setEdit(null)}>বাতিল</Button>
          </div>
        </div>
      )}

      <ul className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={String(r["id"])} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {String(r["name"] ?? r["title"] ?? r["question"] ?? "")} {r["active"] === false && <span className="text-xs text-destructive">(বন্ধ)</span>}
              </p>
              <p className="truncate text-xs text-muted-foreground">{cfg.summary(r)}</p>
            </div>
            <div className="flex shrink-0 gap-1">
              {table === "hero_banners" && (
                <>
                  <Button size="icon" variant="outline" aria-label="উপরে" disabled={i === 0} onClick={() => void move(i, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon" variant="outline" aria-label="নিচে" disabled={i === rows.length - 1} onClick={() => void move(i, 1)}>
                    <ArrowDown />
                  </Button>
                </>
              )}
              <Button size="icon" variant="softOutline" aria-label="এডিট" onClick={() => setEdit(r)}>
                <Pencil />
              </Button>
              <Button size="icon" variant="outline" aria-label="মুছুন" onClick={() => void remove(String(r["id"]))}>
                <Trash2 />
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
