export type DoseSessionStatus = "pending" | "locked" | "completed";

export type DoseSessionState = {
  status: DoseSessionStatus;
  scheduledDate: string;
};

export function initialDoseSessionStatus(doseIndex: number): DoseSessionStatus {
  return doseIndex === 0 ? "pending" : "locked";
}

export function canCompleteDoseSession(
  session: DoseSessionState,
  today: string,
  isAssignedNurse: boolean,
) {
  return isAssignedNurse && session.status === "pending" && session.scheduledDate <= today;
}