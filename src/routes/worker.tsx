import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Banknote, BadgeCheck, Loader2, LockKeyhole, Megaphone, QrCode, RefreshCw, Star, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { workerAction, workerCollectCash, workerFeed, workerNotices } from "@/lib/worker.functions";
import { nurseSendMessage, openChatThread } from "@/lib/catalog.functions";
import { MonitoredChat } from "@/components/chat/MonitoredChat";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MessagesSquare } from "lucide-react";
import { TIER_LABEL, type BookingRow } from "@/lib/booking-types";

export const Route = createFileRoute("/worker")({
  head: () => ({
    meta: [
      { title: "নার্স ও ওয়ার্কার পোর্টাল | শুশ্রূষা" },
      {
        name: "description",
        content: "শুশ্রূষা নার্স ও হেলথ ওয়ার্কারদের জব ফিড, স্ট্যাটাস আপডেট ও আয়ের হিসাব এক জায়গায়।",
      },
      { property: "og:title", content: "নার্স ও ওয়ার্কার পোর্টাল | শুশ্রূষা" },
      { property: "og:description", content: "টিয়ার অনুযায়ী জব ফিড ও ওয়ালেট ড্যাশবোর্ড।" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: WorkerPage,
});

type Feed = Awaited<ReturnType<typeof workerFeed>>;

function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    /* audio unavailable */
  }
}

/** Live camera QR scanner — nurse must scan the patient QR to complete a visit. */
function QrScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState("");
  const [manual, setManual] = useState("");

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");

    void (async () => {
      try {
        const jsQR = (await import("jsqr")).default;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        const tick = () => {
          if (stopped) return;
          if (video.videoWidth) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(img.data, img.width, img.height);
              if (code?.data) {
                stopped = true;
                onResult(code.data);
                return;
              }
            }
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch {
        setErr("ক্যামেরা চালু করা যায়নি — নিচে ট্র্যাকিং আইডি লিখে ভেরিফাই করুন।");
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="card-elevated w-full max-w-sm p-5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-bold text-foreground">
            <QrCode className="size-5 text-primary" /> পেশেন্ট QR স্ক্যান
          </h3>
          <button type="button" aria-label="বন্ধ" onClick={onClose}>
            <X className="size-5 text-muted-foreground" />
          </button>
        </div>
        <video ref={videoRef} muted playsInline className="mt-3 aspect-square w-full rounded-xl bg-muted object-cover" />
        {err && <p className="mt-2 text-xs text-destructive">{err}</p>}
        <div className="mt-3 flex gap-2">
          <Input value={manual} placeholder="#SHU-0000" maxLength={30} onChange={(e) => setManual(e.target.value)} />
          <Button variant="softOutline" onClick={() => manual.trim() && onResult(manual.trim())}>
            ভেরিফাই
          </Button>
        </div>
      </div>
    </div>
  );
}

function WorkerPage() {
  const feedFn = useServerFn(workerFeed);
  const actFn = useServerFn(workerAction);

  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [tier, setTier] = useState<"nurse" | "worker">("nurse");
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const openCount = useRef(0);
  const [scanFor, setScanFor] = useState<BookingRow | null>(null);
  const [scanMsg, setScanMsg] = useState("");
  const openThread = useServerFn(openChatThread);
  const sendFn = useServerFn(nurseSendMessage);
  const [chatFor, setChatFor] = useState<BookingRow | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const cashFn = useServerFn(workerCollectCash);
  const noticesFn = useServerFn(workerNotices);
  const [view, setView] = useState<"jobs" | "news">("jobs");
  const [notices, setNotices] = useState<Awaited<ReturnType<typeof workerNotices>>>([]);
  const [cashScan, setCashScan] = useState(false);
  const [cashQr, setCashQr] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [feeAmount, setFeeAmount] = useState("");
  const [feeNote, setFeeNote] = useState("");

  useEffect(() => {
    if (!feed || view !== "news") return;
    void noticesFn({ data: { code, pin } }).then(setNotices).catch(() => setNotices([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, Boolean(feed)]);

  const onCashScan = useCallback(
    (text: string) => {
      const t = text.replace(/^SHUSHRUSHA:/i, "").replace(/^#/, "").trim().toUpperCase();
      const match = feed?.mine.find((b) => b.tracking_id.toUpperCase() === t);
      setCashScan(false);
      setCashQr(t);
      setCashAmount(String(match?.total ?? match?.amount ?? ""));
    },
    [feed],
  );

  async function confirmCash() {
    try {
      await cashFn({ data: { code, pin, qr: cashQr, amount: Number(cashAmount) } });
      toast.success(`৳${cashAmount} নগদ সংগ্রহ অ্যাডমিনে জমা হয়েছে`);
      setCashQr("");
      await load(code, pin, true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "সংগ্রহ করা যায়নি");
    }
  }

  async function sendFee() {
    if (!chatFor || !Number(feeAmount)) return;
    const text = `অতিরিক্ত সার্ভিস / ড্রেসিং সামগ্রীর ফি বিবরণী: ${feeNote.trim() || "অতিরিক্ত সামগ্রী"} — ৳${Number(feeAmount)}`;
    await sendFn({ data: { code, pin, trackingId: chatFor.tracking_id, text } });
    setFeeAmount("");
    setFeeNote("");
    toast.success("ফি বিবরণী পাঠানো হয়েছে");
  }

  async function startChat(b: BookingRow) {
    setChatFor(b);
    setThreadId(null);
    try {
      const t = await openThread({ data: { trackingId: b.tracking_id } });
      setThreadId(t.id);
    } catch {
      setThreadId(null);
    }
  }

  const load = useCallback(
    async (c: string, p: string, silent = false) => {
      if (!silent) setBusy(true);
      try {
        const res = await feedFn({ data: { code: c, pin: p } });
        if (res.open.length > openCount.current && openCount.current > 0) beep();
        openCount.current = res.open.length;
        setFeed(res);
        setError("");
      } catch {
        if (!silent) setError("কোড বা পিন সঠিক নয়।");
      } finally {
        setBusy(false);
      }
    },
    [feedFn],
  );

  useEffect(() => {
    if (!feed) return;
    const t = window.setInterval(() => void load(code, pin, true), 20000);
    return () => window.clearInterval(t);
  }, [feed, code, pin, load]);

  async function act(
    b: BookingRow,
    action: "accept" | "transit" | "active" | "payment" | "complete",
    payment?: string,
    qr?: string,
  ) {
    const body: {
      code: string;
      pin: string;
      bookingId: string;
      action: typeof action;
      payment?: string;
      qr?: string;
    } = { code, pin, bookingId: b.id, action };
    if (payment) body.payment = payment;
    if (qr) body.qr = qr;
    const result = await actFn({ data: body });
    await load(code, pin, true);
    return result;
  }

  async function completeWithQr(text: string) {
    const b = scanFor;
    if (!b) return;
    try {
      await act(b, "complete", undefined, text);
      toast.success("ডোজটি QR দিয়ে যাচাই হয়েছে — পেমেন্ট ট্র্যাকিং আপডেট হয়েছে।");
      setScanFor(null);
      setScanMsg("");
    } catch (e) {
      setScanMsg(e instanceof Error ? e.message : "QR মিলছে না — সঠিক রোগীর QR স্ক্যান করুন।");
    }
  }

  if (!feed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="card-elevated w-full max-w-sm p-7">
          <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
            <LockKeyhole className="size-6" />
          </span>
          <h1 className="mt-4 text-center text-xl font-bold text-foreground">নার্স ও ওয়ার্কার পোর্টাল</h1>
          <p className="mt-1 text-center text-sm text-muted-foreground">আপনার ইমেইল/আইডি ও পাসওয়ার্ড দিয়ে প্রবেশ করুন।</p>

          <div className="mt-5 grid grid-cols-2 gap-2">
            {(["nurse", "worker"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTier(t)}
                className={`rounded-xl border px-3 py-2 text-xs font-medium ${
                  tier === t ? "border-primary bg-secondary text-primary" : "border-border text-foreground"
                }`}
              >
                {t === "nurse" ? "রেজিস্টার্ড নার্স (BSc/Diploma)" : "হেলথ ওয়ার্কার (MATS/Paramedic)"}
              </button>
            ))}
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <Label htmlFor="wcode">ইমেইল বা নার্স আইডি</Label>
              <Input id="wcode" className="mt-1.5 min-h-11" placeholder="nurse@example.com / NUR-101" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="wpin">পাসওয়ার্ড / পিন</Label>
              <Input
                id="wpin"
                className="mt-1.5"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void load(code, pin)}
              />
            </div>
          </div>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          <Button className="mt-4 w-full" variant="hero" disabled={busy} onClick={() => void load(code, pin)}>
            {busy && <Loader2 className="animate-spin" />} প্রবেশ করুন
          </Button>
        </div>
      </div>
    );
  }

  const w = feed.worker;
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div>
            <h1 className="text-lg font-bold text-foreground">
              {w.name} <span className="text-sm font-medium text-muted-foreground">#{w.nurse_code}</span>
            </h1>
            <p className="text-xs text-muted-foreground">
              {TIER_LABEL[w.tier]} • ⭐ {w.rating} • {w.completed_visits} ভিজিট
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="hero" size="sm" className="min-h-11" onClick={() => setCashScan(true)}>
              <Banknote /> Scan Cash QR
            </Button>
            <Button variant="softOutline" size="sm" className="min-h-11" onClick={() => void load(code, pin)}>
              <RefreshCw /> রিফ্রেশ
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8">
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-border bg-card p-1.5">
          {([["jobs", "আমার কাজ ও আয়"], ["news", "Case Updates & News"]] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`min-h-11 rounded-xl px-3 text-sm font-semibold ${view === id ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {view === "news" ? (
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Megaphone className="size-5 text-primary" /> Case Updates & News
            </h2>
            {notices.length === 0 && <p className="text-sm text-muted-foreground">এখনো কোনো নোটিশ নেই।</p>}
            {notices.map((n) => (
              <article key={n.id} className="card-elevated p-4">
                <p className="font-semibold text-foreground">{n.title}</p>
                <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{n.body}</p>
                <p className="mt-2 text-[11px] text-muted-foreground">{new Date(n.created_at).toLocaleString("bn-BD")}</p>
              </article>
            ))}
          </section>
        ) : (<>
        <section className="grid gap-3 sm:grid-cols-4">
          {[
            { label: "আজকের আয়", value: `৳${feed.earnings.today}` },
            { label: "এই সপ্তাহে", value: `৳${feed.earnings.week}` },
            { label: "মোট আয়", value: `৳${feed.earnings.total}` },
            { label: "কমিশন হার", value: `${feed.earnings.pct}%` },
          ].map((s) => (
            <div key={s.label} className="card-elevated p-4">
              <p className="text-xs text-muted-foreground">{s.label}</p>
              <p className="mt-1 text-xl font-bold text-primary">{s.value}</p>
            </div>
          ))}
        </section>

        <section>
          <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
            <BadgeCheck className="size-5 text-primary" /> নতুন কাজ ({feed.open.length})
          </h2>
          <div className="mt-3 space-y-3">
            {feed.open.length === 0 && <p className="text-sm text-muted-foreground">এখন কোনো নতুন কাজ নেই।</p>}
            {feed.open.map((b) => (
              <article key={b.id} className="card-elevated flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    #{b.tracking_id} — {b.service}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {b.customer_name} • {b.address} • ৳{b.total ?? b.amount ?? 0}
                  </p>
                </div>
                <Button size="sm" variant="hero" onClick={() => void act(b, "accept")}>
                  কাজটি গ্রহণ করুন
                </Button>
              </article>
            ))}
          </div>
        </section>

        <section>
          <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
            <Wallet className="size-5 text-primary" /> আমার কাজ
          </h2>
          <div className="mt-3 space-y-3">
            {feed.mine.length === 0 && <p className="text-sm text-muted-foreground">কোনো কাজ নেই।</p>}
            {feed.mine.map((b) => {
              const doseSessions = b.dose_sessions ?? [];
              const completedDoses = doseSessions.filter((session) => session.status === "completed");
              const currentDose = doseSessions.find(
                (session) => session.status === "pending" && session.scheduledDate <= new Date().toISOString().slice(0, 10),
              );
              const nextDose = doseSessions.find((session) => session.status !== "completed");
              const earnedDosePayout = completedDoses.reduce((sum, session) => sum + session.nurseShare, 0);
              return (
              <article key={b.id} className="card-elevated p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">
                    #{b.tracking_id} — {b.service}
                  </p>
                  <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-primary">
                    {b.status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {b.customer_name} • {b.phone} • {b.address}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  বিল ৳{b.total ?? b.amount ?? 0} • {doseSessions.length ? `আয় ৳${earnedDosePayout} / ৳${b.nurse_share ?? 0}` : `আপনার অংশ ৳${b.nurse_share ?? 0}`} • {b.payment_status}
                </p>
                {doseSessions.length > 0 && (
                  <div className="mt-3 rounded-xl border border-border bg-secondary/40 p-3">
                    <p className="text-sm font-semibold text-foreground">
                      ডোজ অগ্রগতি: {completedDoses.length}/{doseSessions.length} সম্পন্ন
                    </p>
                    {currentDose ? (
                      <p className="mt-1 text-xs text-primary">
                        আজকের সেশন: Day {currentDose.doseNumber} • {currentDose.scheduledDate} • {currentDose.timeSlot}
                      </p>
                    ) : nextDose ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        পরবর্তী সেশন: Day {nextDose.doseNumber} • {nextDose.scheduledDate} • {nextDose.timeSlot}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs font-medium text-success">সব সেশন যাচাই সম্পন্ন</p>
                    )}
                  </div>
                )}
                {b.status !== "Completed" && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="softOutline" onClick={() => void act(b, "transit")}>
                      যাত্রা শুরু
                    </Button>
                    <Button size="sm" variant="softOutline" onClick={() => void act(b, "active")}>
                      সেবা চলছে
                    </Button>
                    <Button size="sm" variant="softOutline" onClick={() => void act(b, "payment", "Cash Collected by Nurse")}>
                      ক্যাশ নেওয়া হয়েছে
                    </Button>
                    <Button size="sm" variant="softOutline" onClick={() => void act(b, "payment", "Paid via bKash")}>
                      বিকাশে পেমেন্ট
                    </Button>
                    <Button size="sm" variant="softOutline" onClick={() => void startChat(b)}>
                      <MessagesSquare /> রোগীর সাথে চ্যাট
                    </Button>
                    {(!doseSessions.length || currentDose) && (
                      <Button size="sm" variant="hero" onClick={() => { setScanMsg(""); setScanFor(b); }}>
                        <QrCode /> QR স্ক্যান করে সম্পন্ন
                      </Button>
                    )}
                  </div>
                )}
                {b.rating && (
                  <p className="mt-2 text-xs text-accent">
                    কাস্টমার রেটিং: {"★".repeat(b.rating)} {b.review ? `— ${b.review}` : ""}
                  </p>
                )}
              </article>
              );
            })}
          </div>
        </section>

        <section>
          <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
            <Star className="size-5 text-primary" /> কাস্টমার ফিডব্যাক
          </h2>
          <div className="mt-3 space-y-2">
            {feed.reviews.length === 0 && <p className="text-sm text-muted-foreground">এখনো কোনো রিভিউ নেই।</p>}
            {feed.reviews.map((r) => (
              <div key={r.id} className="card-elevated p-3 text-sm">
                <span className="text-accent">{"★".repeat(r.rating)}</span>{" "}
                <span className="text-muted-foreground">{r.service}</span>
                {r.review && <p className="mt-1 text-foreground">{r.review}</p>}
              </div>
            ))}
          </div>
        </section>
        </>)}
      </main>
      {cashScan && <QrScanner onResult={onCashScan} onClose={() => setCashScan(false)} />}
      {cashQr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="card-elevated w-full max-w-sm space-y-3 p-5">
            <h3 className="flex items-center gap-2 font-bold text-foreground">
              <Banknote className="size-5 text-primary" /> নগদ সংগ্রহ নিশ্চিত করুন
            </h3>
            <p className="text-sm text-muted-foreground">অর্ডার #{cashQr}</p>
            <div className="space-y-1">
              <Label>সংগৃহীত টাকা (৳)</Label>
              <Input className="min-h-11" type="number" value={cashAmount} onChange={(e) => setCashAmount(e.target.value)} />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="min-h-11 flex-1" onClick={() => setCashQr("")}>বাতিল</Button>
              <Button variant="hero" className="min-h-11 flex-1" disabled={!Number(cashAmount)} onClick={() => void confirmCash()}>
                নিশ্চিত করুন
              </Button>
            </div>
          </div>
        </div>
      )}
      {scanFor && (
        <>
          <QrScanner onResult={(t) => void completeWithQr(t)} onClose={() => setScanFor(null)} />
          {scanMsg && (
            <p className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-destructive px-4 py-2 text-sm text-destructive-foreground">
              {scanMsg}
            </p>
          )}
        </>
      )}
      <Sheet open={Boolean(chatFor)} onOpenChange={(v) => !v && setChatFor(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b border-border p-4 text-left">
            <SheetTitle className="text-base">{chatFor?.customer_name || "রোগী"}</SheetTitle>
            <p className="text-xs text-muted-foreground">অর্ডার #{chatFor?.tracking_id} • {chatFor?.service}</p>
          </SheetHeader>
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/40 p-2">
            <span className="w-full text-[11px] font-semibold text-muted-foreground">অতিরিক্ত সার্ভিস / ড্রেসিং সামগ্রীর ফি বিবরণী</span>
            <Input className="min-h-11 min-w-0 flex-1" placeholder="বিবরণ (যেমন গজ, ব্যান্ডেজ)" value={feeNote} onChange={(e) => setFeeNote(e.target.value)} />
            <Input className="min-h-11 w-24" type="number" placeholder="৳" value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} />
            <Button size="sm" variant="hero" className="min-h-11" disabled={!Number(feeAmount)} onClick={() => void sendFee()}>পাঠান</Button>
          </div>
          <div className="min-h-0 flex-1">
            <MonitoredChat
              threadId={threadId}
              me="nurse"
              templates={["স্বাগতম! আমি আপনার দায়িত্বপ্রাপ্ত নার্স।", "আমি রওনা দিয়েছি 🚗", "লোকেশনে পৌঁছেছি 📍", "সার্ভিস সম্পন্ন হয়েছে ✅"]}
              onSend={async (m) => {
                if (!chatFor) return;
                await sendFn({ data: { code, pin, trackingId: chatFor.tracking_id, ...m } });
              }}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
