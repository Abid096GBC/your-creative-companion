import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { BookingRow, NurseRow } from "@/lib/booking-types";
import { canCompleteDoseSession } from "@/lib/dose-sessions";

const cred = z.object({
  code: z.string().trim().min(2).max(200),
  pin: z.string().trim().min(3).max(64),
});

async function authWorker(code: string, pin: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { findNurse } = await import("@/lib/admin-auth.server");
  const worker = await findNurse(supabaseAdmin, code, pin);
  if (!worker) throw new Error("Invalid worker credentials");
  if (!worker.active) throw new Error("Account inactive");
  return { worker: worker as unknown as NurseRow, supabaseAdmin };
}

export const workerFeed = createServerFn({ method: "POST" })
  .inputValidator((data: z.input<typeof cred>) => cred.parse(data))
  .handler(async ({ data }) => {
    const { worker, supabaseAdmin } = await authWorker(data.code, data.pin);
    const { splitPayout } = await import("@/lib/site");
    const tiers = worker.tier === "nurse" ? ["nurse", "worker"] : ["worker"];
    const { data: open } = await supabaseAdmin
      .from("bookings")
      .select("*")
      // Nurses only receive on-site nursing / injection tasks — lab, doctor and
      // store orders stay in their own admin queues.
      .eq("category", "nursing")
      .is("nurse_id", null)
      .in("tier", tiers)
      .neq("status", "Completed")
      .order("created_at", { ascending: false })
      .limit(60);
    const { data: mine } = await supabaseAdmin
      .from("bookings")
      .select("*")
      .eq("nurse_id", worker.id)
      .order("created_at", { ascending: false })
      .limit(120);
    const myRows = (mine ?? []) as unknown as BookingRow[];
    const completed = myRows.filter((b) => b.status === "Completed");
    const { data: sessionRows } = myRows.length
      ? await supabaseAdmin
          .from("booking_dose_sessions")
          .select("id, booking_id, dose_number, scheduled_date, time_slot, status, completed_at, nurse_share")
          .in("booking_id", myRows.map((booking) => booking.id))
          .order("dose_number")
      : { data: [] };
    const sessions = sessionRows ?? [];
    const courseBookingIds = new Set(sessions.map((session) => session.booking_id));
    const completedSessions = sessions.filter((session) => session.status === "completed");
    const legacyCompleted = completed.filter((booking) => !courseBookingIds.has(booking.id));
    const legacyEarnings = (rows: BookingRow[]) =>
      rows.reduce(
        (sum, booking) => sum + splitPayout(Number(booking.total ?? booking.amount ?? 0), Number(worker.rating)).nurse,
        0,
      );
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
    const sessionEarnings = (rows: typeof completedSessions) =>
      rows.reduce((sum, session) => sum + Number(session.nurse_share ?? 0), 0);
    const sessionsForBooking = new Map<string, typeof sessions>();
    for (const session of sessions) {
      const current = sessionsForBooking.get(session.booking_id) ?? [];
      current.push(session);
      sessionsForBooking.set(session.booking_id, current);
    }
    return {
      worker: {
        id: worker.id,
        name: worker.name,
        nurse_code: worker.nurse_code,
        tier: worker.tier,
        rating: Number(worker.rating),
        completed_visits: worker.completed_visits,
        status: worker.status,
      },
      open: (open ?? []) as unknown as BookingRow[],
      mine: myRows.map((booking) => ({
        ...booking,
        dose_sessions: (sessionsForBooking.get(booking.id) ?? []).map((session) => ({
          doseNumber: session.dose_number,
          scheduledDate: session.scheduled_date,
          timeSlot: session.time_slot,
          status: session.status,
          completedAt: session.completed_at,
          nurseShare: Number(session.nurse_share ?? 0),
        })),
      })),
      earnings: {
        today:
          legacyEarnings(legacyCompleted.filter((booking) => booking.created_at.slice(0, 10) === today)) +
          sessionEarnings(completedSessions.filter((session) => session.completed_at?.slice(0, 10) === today)),
        week:
          legacyEarnings(legacyCompleted.filter((booking) => booking.created_at >= weekAgo)) +
          sessionEarnings(completedSessions.filter((session) => (session.completed_at ?? "") >= weekAgo)),
        total: legacyEarnings(legacyCompleted) + sessionEarnings(completedSessions),
        pct: splitPayout(100, Number(worker.rating)).pct,
        jobs: legacyCompleted.length + completedSessions.length,
      },
      reviews: myRows
        .filter((b) => b.rating)
        .slice(0, 12)
        .map((b) => ({ id: b.id, rating: b.rating ?? 0, review: b.review, service: b.service })),
    };
  });

export const workerAction = createServerFn({ method: "POST" })
  .inputValidator(
    (data: { code: string; pin: string; bookingId: string; action: string; payment?: string; qr?: string }) =>
      z
        .object({
          code: cred.shape.code,
          pin: cred.shape.pin,
          bookingId: z.string().uuid(),
          action: z.enum(["accept", "transit", "active", "payment", "complete"]),
          payment: z.enum(["Paid via bKash", "Cash Collected by Nurse"]).optional(),
          qr: z.string().trim().max(120).optional(),
        })
        .parse(data),
  )
  .handler(async ({ data }) => {
    const { worker, supabaseAdmin } = await authWorker(data.code, data.pin);
    const { splitPayout } = await import("@/lib/site");
    const { data: booking } = await supabaseAdmin.from("bookings").select("*").eq("id", data.bookingId).single();
    if (!booking) throw new Error("Booking not found");
    if (booking.nurse_id && booking.nurse_id !== worker.id) throw new Error("Assigned to someone else");
    if (booking.category && booking.category !== "nursing") throw new Error("Only home nursing orders can be managed here");

    const amount = Number(booking.total ?? booking.amount ?? 0);
    const split = splitPayout(amount, Number(worker.rating));
    const patch: {
      nurse_id?: string;
      status?: string;
      nurse_share?: number;
      platform_share?: number;
      payment_status?: string;
    } = {};

    if (data.action === "accept") {
      patch.nurse_id = worker.id;
      patch.status = "Nurse Assigned";
      patch.nurse_share = split.nurse;
      patch.platform_share = split.platform;
      const { data: sessions } = await supabaseAdmin
        .from("booking_dose_sessions")
        .select("id, dose_number")
        .eq("booking_id", data.bookingId)
        .order("dose_number");
      if (sessions?.length) {
        const totalCents = Math.round(split.nurse * 100);
        const baseCents = Math.floor(totalCents / sessions.length);
        const remainderCents = totalCents - baseCents * sessions.length;
        for (const [index, session] of sessions.entries()) {
          const cents = baseCents + (index === sessions.length - 1 ? remainderCents : 0);
          await supabaseAdmin
            .from("booking_dose_sessions")
            .update({ nurse_share: cents / 100 })
            .eq("id", session.id);
        }
      }
    } else if (data.action === "transit") patch.status = "In Transit";
    else if (data.action === "active") patch.status = "Service Active";
    else if (data.action === "payment") patch.payment_status = data.payment ?? "Cash Collected by Nurse";
    else if (data.action === "complete") {
      const scanned = (data.qr ?? "").trim();
      if (!scanned) throw new Error("QR_REQUIRED");
      const dosePrefix = "SHUSHRUSHA:DOSE:";
      if (scanned.toUpperCase().startsWith(dosePrefix)) {
        if (booking.nurse_id !== worker.id) throw new Error("This order is not assigned to you");
        const token = scanned.slice(dosePrefix.length).trim().toLowerCase();
        const { data: session } = await supabaseAdmin
          .from("booking_dose_sessions")
          .select("id, booking_id, dose_number, scheduled_date, status")
          .eq("session_token", token)
          .maybeSingle();
        if (!session || session.booking_id !== booking.id) throw new Error("QR_MISMATCH");
        if (
          !canCompleteDoseSession(
            { status: session.status as "pending" | "locked" | "completed", scheduledDate: session.scheduled_date },
            new Date().toISOString().slice(0, 10),
            booking.nurse_id === worker.id,
          )
        )
          throw new Error("This dose is locked or not scheduled for today");
        const { data: completedSession, error: completionError } = await supabaseAdmin
          .from("booking_dose_sessions")
          .update({ status: "completed", completed_at: new Date().toISOString(), completed_by: worker.id })
          .eq("id", session.id)
          .eq("status", "pending")
          .select("id")
          .maybeSingle();
        if (completionError) throw new Error(completionError.message);
        if (!completedSession) throw new Error("This dose was already verified");

        const { data: nextSession } = await supabaseAdmin
          .from("booking_dose_sessions")
          .select("id")
          .eq("booking_id", booking.id)
          .eq("dose_number", session.dose_number + 1)
          .eq("status", "locked")
          .maybeSingle();
        if (nextSession) {
          await supabaseAdmin.from("booking_dose_sessions").update({ status: "pending" }).eq("id", nextSession.id);
        }

        const { count } = await supabaseAdmin
          .from("booking_dose_sessions")
          .select("id", { count: "exact", head: true })
          .eq("booking_id", booking.id)
          .neq("status", "completed");
        if ((count ?? 0) === 0) patch.status = "Completed";
      } else {
        const { count } = await supabaseAdmin
          .from("booking_dose_sessions")
          .select("id", { count: "exact", head: true })
          .eq("booking_id", booking.id);
        const scannedTrackingId = scanned.replace(/^SHUSHRUSHA:/i, "").replace(/^#/, "").trim().toUpperCase();
        if (scannedTrackingId !== String(booking.tracking_id).replace(/^#/, "").trim().toUpperCase() || (count ?? 0) > 0)
          throw new Error("QR_MISMATCH");
        if (booking.nurse_id !== worker.id) throw new Error("This order is not assigned to you");
        patch.status = "Completed";
      }
      await supabaseAdmin
        .from("nurses")
        .update({ completed_visits: (worker.completed_visits ?? 0) + 1 })
        .eq("id", worker.id);
    }

    if (Object.keys(patch).length) {
      const { error } = await supabaseAdmin.from("bookings").update(patch).eq("id", data.bookingId);
      if (error) throw new Error(error.message);
    }
    return { ok: true, ...(data.action === "complete" ? { sessionVerified: true } : {}) };
  });

export const workerNotices = createServerFn({ method: "POST" })
  .inputValidator((data: z.input<typeof cred>) => cred.parse(data))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await authWorker(data.code, data.pin);
    const { data: rows } = await supabaseAdmin
      .from("nurse_notices")
      .select("id, title, body, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    return rows ?? [];
  });

export const workerCollectCash = createServerFn({ method: "POST" })
  .inputValidator((data: { code: string; pin: string; qr: string; amount: number }) =>
    z
      .object({
        code: cred.shape.code,
        pin: cred.shape.pin,
        qr: z.string().trim().min(2).max(120),
        amount: z.number().min(1).max(500000),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const { worker, supabaseAdmin } = await authWorker(data.code, data.pin);
    const tracking = data.qr.replace(/^SHUSHRUSHA:/i, "").replace(/^#/, "").trim().toUpperCase();
    const { data: booking } = await supabaseAdmin
      .from("bookings")
      .select("id, tracking_id, nurse_id, payment_status")
      .eq("tracking_id", tracking)
      .maybeSingle();
    if (!booking) throw new Error("এই QR-এর কোনো অর্ডার পাওয়া যায়নি");
    if (booking.nurse_id !== worker.id) throw new Error("এই অর্ডারটি আপনাকে দেওয়া হয়নি");
    if (booking.payment_status === "Paid (Cash)") throw new Error("এই অর্ডারের ক্যাশ আগেই নেওয়া হয়েছে");
    const { error } = await supabaseAdmin
      .from("bookings")
      .update({ payment_status: "Paid (Cash)", payment_method: "Cash", paid_at: new Date().toISOString() })
      .eq("id", booking.id);
    if (error) throw new Error(error.message);
    await supabaseAdmin.from("cash_collections").insert({
      booking_id: booking.id,
      tracking_id: booking.tracking_id,
      nurse_id: worker.id,
      nurse_name: worker.name,
      amount: data.amount,
    });
    return { ok: true, tracking: booking.tracking_id };
  });
