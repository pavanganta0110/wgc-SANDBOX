import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  eventRegistration: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  event: { findFirst: vi.fn() },
  eventRegistrationAddOn: { findMany: vi.fn() },
  eventAddOn: { findMany: vi.fn() },
  paymentAttempt: { findUnique: vi.fn() },
  payment: { findFirst: vi.fn() },
}));
const emit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/events/emitEvent", () => ({ emitEvent: emit }));

import { splitDeposit } from "@/lib/eventRegistration/deposit";
import { gateEventPayment } from "@/lib/eventRegistration/paymentGate";
import { emitEventRegistrationPaid } from "@/lib/eventRegistration/registrationPaidEvent";

const event = { id: "ev1", name: "Retreat", slug: "retreat", givingLinkId: "gl1", priceCents: 20000, priceMode: "PER_ATTENDEE", registrationFmvCents: null };
const reg = (over: Record<string, unknown> = {}) => ({
  id: "r1", churchId: "c1", eventId: "ev1", status: "PENDING", paymentId: null, balancePaymentId: null,
  totalCents: 20000, balanceCents: 15000, attendeeCount: 1, balanceAttemptId: null, balanceAttemptAt: null,
  confirmationCode: "ABC", registrantFirstName: "Sam", registrantLastName: "Student", registrantEmail: "sam@example.edu", ...over,
});
const paidDeposit = { status: "CONFIRMED", paymentId: "p1" };
const gate = (donationAmountCents: number) =>
  gateEventPayment({ registrationId: "r1", churchId: "c1", givingLinkId: "gl1", clientAttemptId: "new", isRecurring: false, donationAmountCents });

beforeEach(() => {
  vi.resetAllMocks();
  db.event.findFirst.mockResolvedValue(event);
  db.eventRegistrationAddOn.findMany.mockResolvedValue([]);
  db.eventAddOn.findMany.mockResolvedValue([]);
  db.eventRegistration.updateMany.mockResolvedValue({ count: 1 });
});

describe("splitDeposit", () => {
  const base = { priceMode: "PER_ATTENDEE", attendeeCount: 2, registrationAmountCents: 40000, totalCents: 41000 };
  it("takes the deposit per attendee and pays extras up front", () => {
    expect(splitDeposit({ ...base, depositCents: 5000 })).toEqual({ dueNowCents: 11000, balanceCents: 30000 });
  });
  it("charges everything when there is no deposit", () => {
    expect(splitDeposit({ ...base, depositCents: null })).toEqual({ dueNowCents: 41000, balanceCents: 0 });
  });
});

describe("gateEventPayment with a deposit", () => {
  it("accepts only the deposit as the first charge", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(reg());
    expect(await gate(20000)).toMatchObject({ ok: false });
    expect(await gate(5000)).toMatchObject({ ok: true, ctx: { installment: "DEPOSIT", benefitValueCents: 5000 } });
  });
  it("accepts only the balance afterwards, and claims it", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(reg(paidDeposit));
    expect(await gate(5000)).toMatchObject({ ok: false });
    expect(await gate(15000)).toMatchObject({ ok: true, ctx: { installment: "BALANCE", benefitValueCents: 15000 } });
    expect(db.eventRegistration.updateMany).toHaveBeenCalledTimes(1);
  });
  it("refuses a second charge while one is in flight", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(reg({ ...paidDeposit, balanceAttemptId: "other", balanceAttemptAt: new Date() }));
    expect(await gate(15000)).toMatchObject({ ok: false, status: 409 });
  });
  it("refuses the loser of a simultaneous claim", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(reg(paidDeposit));
    db.eventRegistration.updateMany.mockResolvedValue({ count: 0 });
    expect(await gate(15000)).toMatchObject({ ok: false, status: 409 });
  });
  it("allows a retry after a declined attempt", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(reg({ ...paidDeposit, balanceAttemptId: "other", balanceAttemptAt: new Date() }));
    db.paymentAttempt.findUnique.mockResolvedValue({ status: "FAILED" });
    expect(await gate(15000)).toMatchObject({ ok: true });
  });
  it("refuses once the balance is paid", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(reg({ ...paidDeposit, balancePaymentId: "p2" }));
    expect(await gate(15000)).toMatchObject({ ok: false, status: 409 });
  });
});

describe("event.registration.paid", () => {
  beforeEach(() => db.payment.findFirst.mockResolvedValue({ amountCents: 5150, donationAmountCents: 5000 }));
  it("says deposit, then balance", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(reg(paidDeposit));
    await emitEventRegistrationPaid("c1", "p1");
    expect(emit.mock.calls[0][0].data).toMatchObject({ installment: "DEPOSIT", amountCents: 5000, balanceDueCents: 15000, event: { name: "Retreat" }, registrant: { email: "sam@example.edu" } });
    db.eventRegistration.findFirst.mockResolvedValue(reg({ ...paidDeposit, balancePaymentId: "p2" }));
    await emitEventRegistrationPaid("c1", "p2");
    expect(emit.mock.calls[1][0].data).toMatchObject({ installment: "BALANCE", balanceDueCents: 0 });
  });
  it("is silent for an ordinary gift", async () => {
    db.eventRegistration.findFirst.mockResolvedValue(null);
    await emitEventRegistrationPaid("c1", "p9");
    expect(emit).not.toHaveBeenCalled();
  });
});
