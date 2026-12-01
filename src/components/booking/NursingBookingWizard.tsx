import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  ImageUp,
  MapPin,
  Stethoscope,
  Trash2,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fileToCompressedDataUrl } from "@/lib/image-compress";
import { CONVENIENCE_FEE } from "@/lib/site";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { createBooking } from "@/lib/bookings.functions";
import { recordBkashPayment } from "@/lib/catalog.functions";
import { validatePromo } from "@/lib/customer.functions";
import { bkashStart } from "@/lib/bkash.functions";
import { calculatePricing } from "@/lib/pricingCalculator";
import { loadGamer, loadProfile, loadWallet, saveGamer, saveWallet } from "@/lib/account-store";
import { INJECTION_DISCOUNT_KEY, injectionNet, type InjectionItem } from "@/lib/injections";
import { BkashCheckout, BkashOption } from "@/components/payment/BkashCheckout";
import { BODY_PARTS, BodyPartSelector, DoseScheduler, MedicineSearch, StitchCounter, type Dose } from "@/components/booking/ServiceExtras";
import { PatientSelectorModal } from "@/components/booking/PatientSelectorModal";
import { toNursingService } from "@/lib/booking-links";
import {
  loadPatients,
  newTrackingId,
  removePatient,
  saveOrder,
  savedLocation,
  type LocalOrder,
  type Patient,
} from "@/lib/orders-store";

type Item = { id: string; title: string; en: string; price: number; duration: string };

const BASE_SERVICES: Item[] = [
  { id: "dressing", title: "ড্রেসিং", en: "Wound Dressing", price: 300, duration: "≈ ৩০ মিনিট" },
  { id: "injection", title: "ইনজেকশন / ক্যানুলা", en: "Injection / Cannula", price: 300, duration: "≈ ২০ মিনিট" },
  { id: "postop", title: "পোস্ট-সার্জারি কেয়ার", en: "Post-Surgery Care", price: 800, duration: "≈ ১ ঘন্টা" },
  { id: "elderly", title: "বয়স্ক সেবা", en: "Elderly Care", price: 1200, duration: "≈ ৪ ঘন্টা শিফট" },
  { id: "physio", title: "ফিজিওথেরাপি", en: "Physiotherapy", price: 700, duration: "≈ ৪৫ মিনিট" },
  { id: "saline", title: "স্যালাইন পুশ / IV সেটআপ", en: "Saline & IV Setup", price: 600, duration: "≈ ১ ঘন্টা" },
  { id: "suturing", title: "সেলাই ও সেলাই কাটা", en: "Suturing / Stitch Removal", price: 300, duration: "≈ ৪৫ মিনিট" },
  { id: "nebulizer", title: "নেবুলাইজার সেবা", en: "Nebulizer", price: 100, duration: "≈ ২০ মিনিট" },
  { id: "vitals", title: "ভাইটাল চেক", en: "Health Vitals Check", price: 100, duration: "≈ ১৫ মিনিট" },
];

const SLOTS = [
  { id: "morning", label: "সকাল / Morning", time: "৮টা – ১২টা" },
  { id: "afternoon", label: "দুপুর / Afternoon", time: "১২টা – ৫টা" },
  { id: "evening", label: "সন্ধ্যা / Evening", time: "৫টা – ১০টা" },
];

const STEPS = ["সার্ভিস", "রোগী", "সময়", "নোট", "পেমেন্ট"];

export function NursingBookingWizard({ initialService }: { initialService?: string | undefined }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>(
    initialService ? [toNursingService(initialService)] : [],
  );
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patientId, setPatientId] = useState("");
  const [date, setDate] = useState("");
  const [slot, setSlot] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [prescription, setPrescription] = useState("");
  const [payment, setPayment] = useState<"cash" | "wallet" | "bkash">("cash");
  const [services, setServices] = useState<Item[]>(BASE_SERVICES);
  const [medicine, setMedicine] = useState<InjectionItem | null>(null);
  const [doses, setDoses] = useState<Dose[]>([{ date: "", slot: "" }]);
  const [bodyPart, setBodyPart] = useState("");
  const [stitches, setStitches] = useState(0);
  const [bkashOpen, setBkashOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const book = useServerFn(createBooking);
  const recordPay = useServerFn(recordBkashPayment);
  const checkPromo = useServerFn(validatePromo);
  const startBkash = useServerFn(bkashStart);
  const [promo, setPromo] = useState("");
  const [applied, setApplied] = useState(0);
  const [promoMsg, setPromoMsg] = useState("");
  const [wantsInjection, setWantsInjection] = useState<"yes" | "no" | "">("");
  const [bringMeds, setBringMeds] = useState<"yes" | "no" | "">("");
  const [cannula, setCannula] = useState(false);
  const [fees, setFees] = useState({ visit: CONVENIENCE_FEE, cannula: 150 });
  const [injDisc, setInjDisc] = useState(0);
  const [useCash, setUseCash] = useState(false);
  const [cashAvail, setCashAvail] = useState(0);

  useEffect(() => {
    setPatients(loadPatients());
    setAddress(savedLocation());
    setCashAvail(loadWallet() + Math.floor(loadGamer().points / 100) * 10);
    void supabase
      .from("app_settings")
      .select("key, value")
      .in("key", ["visit_charge", "cannula_fee", INJECTION_DISCOUNT_KEY])
      .then(({ data }) => {
        const m = Object.fromEntries((data ?? []).map((r) => [r.key, Number(r.value)]));
        setFees({
          visit: Number.isFinite(m["visit_charge"]) ? m["visit_charge"]! : CONVENIENCE_FEE,
          cannula: Number.isFinite(m["cannula_fee"]) ? m["cannula_fee"]! : 150,
        });
        setInjDisc(Number.isFinite(m[INJECTION_DISCOUNT_KEY]) ? m[INJECTION_DISCOUNT_KEY]! : 0);
      });
    // Admin-managed prices override the defaults.
    void supabase
      .from("services")
      .select("service_key, price")
      .then(({ data }) => {
        if (!data?.length) return;
        const map = new Map(data.map((r) => [r.service_key === "dressing" ? "dressing" : r.service_key, Number(r.price)]));
        setServices(BASE_SERVICES.map((s) => (map.has(s.id) ? { ...s, price: map.get(s.id)! } : s)));
      });
  }, []);

  const chosen = useMemo(() => services.filter((s) => picked.includes(s.id)), [picked, services]);
  const hasInjection = picked.includes("injection");
  const hasWound = picked.includes("dressing") || picked.includes("suturing");
  const doseCount = hasInjection ? doses.length : 1;
  // Discounted injection price: admin sets the % off; the regular price is shown crossed out.
  const medPrice = hasInjection && bringMeds === "yes" ? injectionNet(medicine ?? { price: 0 }, injDisc) : 0;
  const linePrice = (s: Item) => (s.id === "injection" ? (s.price + medPrice) * doseCount : s.price);
  const cannulaFee = hasInjection && cannula ? fees.cannula : 0;
  const pricing = useMemo(
    () =>
      calculatePricing({
        services: chosen,
        medPrice,
        doseCount,
        cannulaFee,
        visitFee: fees.visit,
        promoDiscount: applied,
        walletCash: useCash ? cashAvail : 0,
      }),
    [chosen, medPrice, doseCount, cannulaFee, fees.visit, applied, useCash, cashAvail],
  );
  const serviceTotal = pricing.serviceTotal;
  // Visit / delivery charge is always added once, regardless of push count.
  const gross = pricing.gross;
  const walletDiscount = pricing.walletDiscount;
  const total = pricing.total;
  const patient = patients.find((p) => p.id === patientId);

  const canNext = [
    picked.length > 0 && (!hasInjection || (wantsInjection !== "" && (wantsInjection === "no" || (bringMeds !== "" && (bringMeds === "no" || Boolean(medicine)))))),
    Boolean(patientId),
    Boolean(
      address.trim() &&
        (hasInjection ? doses.every((d) => d.date && d.slot) : date && slot),
    ),
    true,
    true,
  ][step];

  function toggle(id: string) {
    setPicked((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  }

  async function applyPromo() {
    const code = promo.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await checkPromo({ data: { code, subtotal: serviceTotal } });
      setApplied(res.ok ? res.discount : 0);
      setPromoMsg(res.ok ? `✅ ${res.label} প্রয়োগ হয়েছে` : `⚠️ ${res.message}`);
    } catch {
      setApplied(0);
      setPromoMsg("কোড যাচাই করা যায়নি।");
    }
  }

  async function onFile(file?: File) {
    if (!file) return;
    setPrescription(await fileToCompressedDataUrl(file));
  }

  /** Books the order on the server and returns the unpaid local order; marks it paid when a bKash trxId is given. */
  async function persistOrder(trxId?: string): Promise<{ trackingId: string; unpaid: LocalOrder } | null> {
    if (!patient) return null;
    setBusy(true);
    const profile = loadProfile();
    const slotLabel = (id: string) => SLOTS.find((s) => s.id === id)?.label ?? id;
    const firstDate = hasInjection ? doses[0]?.date ?? "" : date;
    const firstSlot = hasInjection ? doses[0]?.slot ?? "" : slot;
    const extras = [
      bringMeds === "yes" && medicine ? `ওষুধ (নার্স আনবে): ${medicine.brand} ${medicine.strength}` : "",
      hasInjection && wantsInjection === "yes" && bringMeds === "no" ? "ওষুধ: রোগীর নিজস্ব ওষুধ" : "",
      hasInjection ? `ক্যানুলা: ${cannula ? "হ্যাঁ" : "না"}` : "",
      hasInjection && doses.length > 1 ? `ডোজ: ${doses.map((d) => `${d.date} ${slotLabel(d.slot)}`).join("; ")}` : "",
      bodyPart ? `অংশ: ${BODY_PARTS.find((b) => b.id === bodyPart)?.label}` : "",
      stitches ? `সেলাই: ${stitches}` : "",
    ].filter(Boolean);
    let trackingId = newTrackingId();
    let unpaidSessionAccessKey: string | undefined;
    let unpaidDoseSessions: LocalOrder["doseSessions"] = [];
    try {
      const res = await book({
        data: {
          service: chosen.map((s) => s.en).join(", "),
          category: "nursing",
          customer_name: patient.name,
          phone: profile.phone || "01000000000",
          address,
          details: { relation: patient.relation, extras: extras.join(" | ") },
          ...(bodyPart ? { body_region: bodyPart } : {}),
          ...(stitches ? { stitch_count: stitches } : {}),
          amount: gross,
          discount: walletDiscount + applied,
          notes: [notes, ...extras].filter(Boolean).join("\n").slice(0, 600),
          time_slot: `${firstDate} ${slotLabel(firstSlot)}`,
          payment_method: payment === "bkash" ? "bKash" : "Cash",
          ...(hasInjection
            ? {
                dose_sessions: doses.map((dose) => ({
                  scheduled_date: dose.date,
                  time_slot: slotLabel(dose.slot),
                })),
              }
            : {}),
        },
      });
      trackingId = res.trackingId;
      if (res.sessionAccessKey) unpaidSessionAccessKey = res.sessionAccessKey;
      unpaidDoseSessions = res.doseSessions;
      if (trxId) await recordPay({ data: { trackingId, trxId } });
    } catch {
      toast.error("সার্ভারে সেভ করা যায়নি — লোকালি সেভ হয়েছে");
    }
    setBusy(false);
    const unpaid: LocalOrder = {
      id: trackingId,
      category: "nursing",
      serviceName: chosen.map((s) => s.title).join(", "),
      date: firstDate,
      slot: slotLabel(firstSlot) + (hasInjection && doses.length > 1 ? ` (+${doses.length - 1} ডোজ)` : ""),
      status: "Assigned",
      patientName: patient.name,
      patientRelation: patient.relation,
      address,
      notes: [notes, ...extras].filter(Boolean).join("\n"),
      prescription,
      ...(unpaidSessionAccessKey ? { sessionAccessKey: unpaidSessionAccessKey } : {}),
      ...(unpaidDoseSessions.length ? { doseSessions: unpaidDoseSessions } : {}),
      payment: payment === "cash" ? "Cash on Service" : payment === "wallet" ? "Shushrusha Wallet" : "bKash PGW",
      amount: total,
      nurse: {
        name: "সুমাইয়া আক্তার",
        qualification: "Senior B.Sc Nurse",
        phone: "+8801628402283",
        eta: "৪৫ মিনিটের মধ্যে",
      },
      createdAt: new Date().toISOString(),
    };
    return { trackingId, unpaid };
  }

  function spendWallet(discount: number) {
    if (discount <= 0) return;
    let left = discount;
    const w = loadWallet();
    const fromWallet = Math.min(w, left);
    saveWallet(w - fromWallet);
    left -= fromWallet;
    if (left > 0) {
      const g = loadGamer();
      saveGamer({ ...g, points: Math.max(0, g.points - Math.ceil(left / 10) * 100) });
    }
  }

  async function confirm(trxId?: string) {
    const saved = await persistOrder(trxId);
    if (!saved) return;
    spendWallet(walletDiscount);
    saveOrder({
      ...saved.unpaid,
      ...(trxId ? { paymentStatus: "Paid" as const, paymentMethod: "bKash PGW", trxId } : {}),
    });
    void navigate({ to: "/orders" });
  }

  /** Real bKash Tokenized Checkout: book unpaid, then hand the payer over to bKash. */
  async function startLiveBkash(acc: string) {
    const saved = await persistOrder();
    if (!saved) return;
    spendWallet(walletDiscount);
    saveOrder(saved.unpaid);
    const res = await startBkash({ data: { trackingId: saved.trackingId, amount: total, phone: acc } });
    if (res.live && res.url) window.location.href = res.url;
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <ol className="flex items-center gap-1">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-1 flex-col items-center gap-1">
            <span
              className={`flex size-8 items-center justify-center rounded-full text-xs font-semibold ${
                i <= step ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
              }`}
            >
              {i < step ? <Check className="size-4" /> : i + 1}
            </span>
            <span className={`text-[11px] ${i <= step ? "text-foreground" : "text-muted-foreground"}`}>{s}</span>
          </li>
        ))}
      </ol>

      <div className="rounded-2xl border border-border bg-card p-4 shadow-card sm:p-6">
        {step === 0 && (
          <section className="space-y-3">
            <h2 className="text-lg font-bold text-foreground">সার্ভিস নির্বাচন করুন</h2>
            {services.map((s) => {
              const on = picked.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggle(s.id)}
                  className={`flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                    on ? "border-primary bg-primary/5" : "border-border bg-background hover:border-primary/40"
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-foreground">{s.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {s.en} • {s.duration}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-bold text-primary">৳{s.price}</span>
                </button>
              );
            })}
            {hasInjection && (
              <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
                <Label>ইনজেকশন এর মেডিসিন দিতে হবে কি?</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(["yes", "no"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => {
                        setWantsInjection(v);
                        if (v === "no") {
                          setMedicine(null);
                          setBringMeds("");
                        }
                      }}
                      className={`min-h-11 rounded-xl border text-sm font-semibold ${
                        wantsInjection === v ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground"
                      }`}
                    >
                      {v === "yes" ? "হ্যাঁ" : "না"}
                    </button>
                  ))}
                </div>
                {wantsInjection === "yes" && (
                  <>
                    <Label>ইনজেকশনের সাথে ওষুধ আনতে হবে কি?</Label>
                    <div className="grid grid-cols-2 gap-2">
                      {(["yes", "no"] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => {
                            setBringMeds(v);
                            if (v === "no") setMedicine(null);
                          }}
                          className={`min-h-11 rounded-xl border text-sm font-semibold ${
                            bringMeds === v ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground"
                          }`}
                        >
                          {v === "yes" ? "হ্যাঁ (নার্স আনবে)" : "না (আমরা দেব)"}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {bringMeds === "yes" && (
                  <>
                    <Label>ওষুধের নাম লিখুন (যেমন Ceftron)</Label>
                    <MedicineSearch value={medicine} onChange={setMedicine} discountPct={injDisc} />
                    {medicine && (
                      <p className="text-xs text-foreground">
                        {medicine.brand} {medicine.strength} • {medicine.company} —{" "}
                        <span className="text-muted-foreground line-through">৳{medicine.price}</span>{" "}
                        <span className="font-bold text-primary">৳{medPrice}</span>
                        {injDisc > 0 && (
                          <span className="ml-1 rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-bold text-destructive">
                            -{injDisc}% OFF
                          </span>
                        )}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">ওষুধের দাম প্রতি পুশে যোগ হবে। পুশ / ডোজ সংখ্যা পরের ধাপে বেছে নিন।</p>
                  </>
                )}
                <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-background px-3">
                  <span className="text-sm font-medium text-foreground">ক্যানুলা প্রয়োজন? <span className="text-xs text-muted-foreground">(+৳{fees.cannula} কিট ফি)</span></span>
                  <input type="checkbox" className="size-5 accent-primary" checked={cannula} onChange={(e) => setCannula(e.target.checked)} />
                </label>
              </div>
            )}
            {hasWound && (
              <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
                <Label>ক্ষতের স্থান নির্বাচন করুন</Label>
                <BodyPartSelector value={bodyPart} onChange={setBodyPart} />
                <Label className="block text-center">সেলাই সংখ্যা</Label>
                <StitchCounter value={stitches} onChange={setStitches} />
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              ভিজিট / ডেলিভারি চার্জ ৳{fees.visit} সবসময় মোট বিলের সাথে যুক্ত হবে।
            </p>
          </section>
        )}

        {step === 1 && (
          <section className="space-y-3">
            <h2 className="text-lg font-bold text-foreground">রোগী নির্বাচন করুন</h2>
            {patients.length === 0 && (
              <p className="text-sm text-muted-foreground">কোনো সেভ করা রোগী নেই — নতুন যোগ করুন।</p>
            )}
            {patients.map((p) => (
              <div
                key={p.id}
                className={`flex min-h-[56px] items-center gap-3 rounded-xl border p-3 ${
                  patientId === p.id ? "border-primary bg-primary/5" : "border-border bg-background"
                }`}
              >
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setPatientId(p.id)}>
                  <span className="block font-semibold text-foreground">
                    {p.relation} — {p.name}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {p.age ? `${p.age} বছর • ` : ""}
                    {p.gender}
                    {p.conditions ? ` • ${p.conditions}` : ""}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="মুছুন"
                  className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    removePatient(p.id);
                    setPatients(loadPatients());
                    if (patientId === p.id) setPatientId("");
                  }}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            <PatientSelectorModal
              onSaved={(p) => {
                setPatients(loadPatients());
                setPatientId(p.id);
              }}
            />
          </section>
        )}

        {step === 2 && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-foreground">তারিখ, সময় ও ঠিকানা</h2>
            {hasInjection ? (
              <div className="space-y-2">
                <Label>ডোজ সংখ্যা ও প্রতিটি ডোজের সময়</Label>
                <DoseScheduler doses={doses} onChange={setDoses} slots={SLOTS} />
              </div>
            ) : (
            <>
            <div className="space-y-2">
              <Label htmlFor="b-date">তারিখ / Date</Label>
              <Input id="b-date" type="date" className="min-h-11" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>
                <Clock className="mr-1 inline size-4" /> টাইম স্লট
              </Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {SLOTS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSlot(s.id)}
                    className={`min-h-[56px] rounded-xl border px-3 text-sm transition-colors ${
                      slot === s.id
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-border bg-background text-muted-foreground"
                    }`}
                  >
                    <span className="block font-semibold">{s.label}</span>
                    <span className="block text-xs">{s.time}</span>
                  </button>
                ))}
              </div>
            </div>
            </>
            )}
            <div className="space-y-2">
              <Label htmlFor="b-addr">
                <MapPin className="mr-1 inline size-4" /> সার্ভিস ঠিকানা
              </Label>
              <Textarea id="b-addr" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="বাসা / রোড / এলাকা" />
              <p className="text-xs text-muted-foreground">সেভ করা লোকেশন থেকে অটো-ফিল — এই বুকিংয়ের জন্য বদলাতে পারেন।</p>
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-foreground">মেডিকেল নোট ও প্রেসক্রিপশন</h2>
            <div className="space-y-2">
              <Label htmlFor="b-notes">অর্ডার বিবরণ / মেডিকেল নির্দেশনা</Label>
              <Textarea
                id="b-notes"
                rows={5}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="যেমন: রোগী ডায়াবেটিক, ড্রেসিং সাবধানে করতে হবে।"
              />
            </div>
            <label className="flex min-h-[112px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-4 text-center">
              <ImageUp className="size-6 text-primary" />
              <span className="text-sm font-medium text-foreground">প্রেসক্রিপশন ছবি আপলোড (ঐচ্ছিক)</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
            </label>
            {prescription && (
              <img src={prescription} alt="আপলোড করা প্রেসক্রিপশন" className="max-h-48 rounded-xl border border-border" />
            )}
          </section>
        )}

        {step === 4 && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-foreground">সারসংক্ষেপ ও পেমেন্ট</h2>
            <div className="space-y-1 rounded-xl border border-border bg-secondary/40 p-3 text-sm">
              {chosen.map((s) => (
                <div key={s.id} className="flex justify-between">
                  <span className="text-muted-foreground">{s.title}</span>
                  <span className="font-medium text-foreground">
                    {s.id === "injection" && doseCount > 1 ? `${doseCount} × ৳${s.price + medPrice} = ` : ""}৳{linePrice(s)}
                  </span>
                </div>
              ))}
              {cannulaFee > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">ক্যানুলা কিট</span>
                  <span className="font-medium text-foreground">৳{cannulaFee}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">ভিজিট / ডেলিভারি চার্জ</span>
                <span className="font-medium text-foreground">৳{fees.visit}</span>
              </div>
              {walletDiscount > 0 && (
                <div className="flex justify-between text-success">
                  <span>শুশ্রূষা ক্যাশ</span>
                  <span>-৳{walletDiscount}</span>
                </div>
              )}
              {applied > 0 && (
                <div className="flex justify-between text-success">
                  <span>প্রোমো ছাড়</span>
                  <span>-৳{applied}</span>
                </div>
              )}
              <div className="mt-2 flex justify-between border-t border-border pt-2 text-base font-bold text-primary">
                <span>মোট</span>
                <span>৳{total}</span>
              </div>
            </div>

            <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-background px-3">
              <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Wallet className="size-4 text-primary" /> শুশ্রূষা ক্যাশ ব্যবহার করুন (৳{cashAvail} আছে)
              </span>
              <input type="checkbox" className="size-5 accent-primary" disabled={cashAvail <= 0} checked={useCash} onChange={(e) => setUseCash(e.target.checked)} />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <BkashOption selected={payment === "bkash"} onClick={() => setPayment("bkash")} />
              {(
                [
                  { id: "cash", label: "ক্যাশ অন সার্ভিস", icon: Stethoscope },
                ] as const
              ).map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setPayment(o.id)}
                  className={`flex min-h-[56px] items-center gap-2 rounded-xl border px-3 text-sm transition-colors ${
                    payment === o.id
                      ? "border-primary bg-primary/5 text-primary"
                      : "border-border bg-background text-muted-foreground"
                  }`}
                >
                  <o.icon className="size-4" /> {o.label}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <Input
                className="min-h-11"
                value={promo}
                onChange={(e) => setPromo(e.target.value)}
                placeholder="ডিসকাউন্ট কোড (CARE10)"
              />
              <Button variant="softOutline" className="min-h-11" onClick={applyPromo}>
                প্রয়োগ
              </Button>
            </div>
            {promoMsg && <p className="text-xs text-muted-foreground">{promoMsg}</p>}

            <Button
              variant="hero"
              size="lg"
              className="min-h-12 w-full"
              disabled={busy}
              onClick={() => (payment === "bkash" ? setBkashOpen(true) : void confirm())}
            >
              {payment === "bkash" ? "বিকাশে পেমেন্ট করুন" : "বুকিং নিশ্চিত করুন"} • ৳{total}
            </Button>
            <BkashCheckout
              open={bkashOpen}
              amount={total}
              onClose={() => setBkashOpen(false)}
              liveStart={startLiveBkash}
              onSuccess={(trx) => {
                setBkashOpen(false);
                void confirm(trx);
              }}
            />
          </section>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        <Button
          variant="outline"
          className="min-h-11"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
        >
          <ArrowLeft /> পেছনে
        </Button>
        {step < STEPS.length - 1 && (
          <Button variant="hero" className="min-h-11" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
            পরবর্তী <ArrowRight />
          </Button>
        )}
      </div>
    </div>
  );
}
