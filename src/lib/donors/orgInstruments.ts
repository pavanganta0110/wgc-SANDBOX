import * as React from "react";
import { prisma } from "@/lib/prisma";

const load = (churchId: string) =>
  prisma.finixPaymentInstrumentSnapshot.findMany({
    where: { churchId, donorId: { not: null } },
    select: { finixPaymentInstrumentId: true, donorId: true },
  });

// Remembered for the length of one page render only; outside a render (jobs, routes, tests) it reads every time.
const remembered: typeof load = typeof React.cache === "function" ? React.cache(load) : load;

/** The payment instruments that belong to donors: all of the organization's, or the given donors' only. */
export function loadDonorInstruments(churchId: string, donorIdIn?: string[]) {
  if (!donorIdIn) return remembered(churchId);
  return prisma.finixPaymentInstrumentSnapshot.findMany({
    where: { churchId, donorId: { in: donorIdIn } },
    select: { finixPaymentInstrumentId: true, donorId: true },
  });
}
