import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Check, LockKeyhole, RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import { WhatsAppFab } from "@/components/WhatsAppFab";
import { readDoseSessions } from "@/lib/bookings.functions";
import { updateOrderStatus, useOrders } from "@/lib/orders-store";

type SessionSnapshot = {
  id: string;
  doseNumber: number;
  scheduledDate: string;
  timeSlot: string;
  sessionToken: string;
  status: string;
  completedAt: string | null;
  nurseName: string | null;
  nurseShare: number;
};

export const Route = createFileRoute("/orders/$id")({
  head: () => ({
    meta: [
      { title: "Order details | Shushrusha Home Nursing" },
      { name: "description", content: "View each home nursing dose, its verification QR, and completion progress." },
      { property: "og:title", content: "Order details | Shushrusha" },
      { property: "og:description", content: "Dose-by-dose home nursing service progress and verification." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OrderDetailsPage,
});

function OrderDetailsPage() {
  const { id } = Route.useParams();
  const orders = useOrders();
  const order = orders.find((row) => row.id === id);
  const readSessions = useServerFn(readDoseSessions);
  const [sessions, setSessions] = useState<SessionSnapshot[]>([]);
  const [qrImages, setQrImages] = useState<Record<string, string>>({});
  const [bookingStatus, setBookingStatus] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    const localSessions = order?.doseSessions ?? [];
    setSessions(
      localSessions.map((session, index) => ({
        id: `local-${order?.id ?? id}-${session.doseNumber}`,
        doseNumber: session.doseNumber,
        scheduledDate: session.scheduledDate,
        timeSlot: session.timeSlot,
        sessionToken: session.sessionToken,
        status: index === 0 ? "pending" : "locked",
        completedAt: null,
        nurseName: null,
        nurseShare: 0,
      })),
    );
  }, [id, order?.doseSessions, order?.id]);

  useEffect(() => {
    const sessionAccessKey = order?.sessionAccessKey;
    if (!order || !sessionAccessKey || order.category !== "nursing") return;
    const trackingId = order.id;
    let active = true;
    const refresh = async () => {
      setRefreshing(true);
      try {
        const result = await readSessions({ data: { trackingId, sessionAccessKey } });
        if (!active || !result) return;
        setSessions(result.sessions);
        setBookingStatus(result.bookingStatus);
        if (result.bookingStatus === "Completed") updateOrderStatus(trackingId, "Completed");
      } catch {
        // Keep the most recent verified session state visible while the connection recovers.
      } finally {
        if (active) setRefreshing(false);
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [order?.category, order?.id, order?.sessionAccessKey, readSessions, refreshVersion]);

  useEffect(() => {
    let active = true;
    void Promise.all(
      sessions.map(async (session) => {
        const image = await QRCode.toDataURL(`SHUSHRUSHA:DOSE:${session.sessionToken}`, { width: 256, margin: 1 });
        return [session.id, image] as const;
      }),
    ).then((entries) => {
      if (active) setQrImages(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [sessions]);

  const completedCount = sessions.filter((session) => session.status === "completed").length;
  const today = new Date().toISOString().slice(0, 10);

  function sessionState(session: SessionSnapshot) {
    if (session.status === "completed") return "completed";
    if (session.scheduledDate > today) return "locked";
    return session.status === "pending" ? "pending" : "locked";
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        <Button asChild variant="softOutline" className="min-h-11">
          <Link to="/orders">
            <ArrowLeft /> My orders
          </Link>
        </Button>

        {!order ? (
          <section className="rounded-2xl border border-dashed border-border p-8 text-center">
            <p className="font-semibold text-foreground">Order not found on this device.</p>
            <p className="mt-1 text-sm text-muted-foreground">Open it from the My Orders list where it was saved.</p>
          </section>
        ) : (
          <>
            <header className="rounded-2xl border border-border bg-card p-4 shadow-card sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-primary">Order #{order.id}</p>
                  <h1 className="mt-1 text-xl font-bold text-foreground">{order.serviceName}</h1>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {order.patientName} • {order.date} • {order.slot}
                  </p>
                </div>
                <Button
                  variant="softOutline"
                  className="min-h-11"
                  disabled={refreshing}
                  onClick={() => setRefreshVersion((version) => version + 1)}
                >
                  <RefreshCw className={refreshing ? "animate-spin" : ""} /> Refresh
                </Button>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">{order.address}</p>
              <p className="mt-2 text-lg font-bold text-primary">৳{order.amount}</p>
              {bookingStatus && <p className="mt-1 text-xs text-muted-foreground">Service status: {bookingStatus}</p>}
            </header>

            {sessions.length > 0 ? (
              <section className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-foreground">Dose progress</h2>
                    <p className="text-sm text-muted-foreground">
                      {completedCount} of {sessions.length} sessions completed
                    </p>
                  </div>
                </div>

                {sessions.length === 1 && sessions[0] ? (
                  <DoseSessionCard
                    session={sessions[0]}
                    state={sessionState(sessions[0])}
                    qr={qrImages[sessions[0].id]}
                  />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {sessions.map((session) => (
                      <DoseSessionCard
                        key={session.id}
                        session={session}
                        state={sessionState(session)}
                        qr={qrImages[session.id]}
                      />
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
                <h2 className="font-bold text-foreground">Service status</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {bookingStatus || order.status} • {order.paymentStatus ?? order.payment}
                </p>
              </section>
            )}
          </>
        )}
      </main>
      <WhatsAppFab />
      <Footer />
    </div>
  );
}

function DoseSessionCard({
  session,
  state,
  qr,
}: {
  session: SessionSnapshot;
  state: "completed" | "pending" | "locked";
  qr: string | undefined;
}) {
  const label = state === "completed" ? "Completed" : state === "pending" ? "Active session" : "Upcoming · Locked";
  const shell =
    state === "completed"
      ? "border-success/30 bg-success/10"
      : state === "pending"
        ? "border-primary/30 bg-primary/5"
        : "border-border bg-secondary/40";

  return (
    <article className={`rounded-xl border p-4 ${shell}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-foreground">Day {session.doseNumber}</h3>
        <span className="flex items-center gap-1 text-xs font-semibold text-foreground">
          {state === "completed" ? <Check className="size-4 text-success" /> : state === "locked" ? <LockKeyhole className="size-4 text-muted-foreground" /> : null}
          {label}
        </span>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{session.scheduledDate} • {session.timeSlot}</p>
      {state === "completed" ? (
        <div className="mt-3 rounded-lg border border-success/20 bg-card/70 p-3 text-sm">
          <p className="font-semibold text-success">✅ Completed</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {session.completedAt ? new Date(session.completedAt).toLocaleString("en-BD") : "Verified"}
          </p>
          <p className="mt-1 text-xs text-foreground">Nurse: {session.nurseName ?? "Assigned nurse"}</p>
        </div>
      ) : qr ? (
        <div className="mt-3 rounded-lg border border-border bg-card p-3 text-center">
          <img src={qr} alt={`Day ${session.doseNumber} nurse verification QR`} className="mx-auto size-32" />
          <p className="mt-1 text-[11px] text-muted-foreground">
            {state === "pending" ? "Show this code to your nurse after the visit." : "This session can only be verified on its scheduled day."}
          </p>
        </div>
      ) : (
        <div className="mt-3 flex h-40 items-center justify-center rounded-lg border border-border bg-card text-sm text-muted-foreground">
          Preparing session QR…
        </div>
      )}
    </article>
  );
}