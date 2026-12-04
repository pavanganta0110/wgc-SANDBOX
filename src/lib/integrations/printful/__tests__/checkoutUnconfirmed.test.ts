import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/giving/merchantRates", async () => {
  const { DEFAULT_RATES } = await import("@/lib/giving/feeRates");
  return { getFeeRates: vi.fn(async () => DEFAULT_RATES) };
});
vi.mock("@/lib/giving/serverFeeStrategy", () => ({
  resolveWgcTransferFeeStrategy: vi.fn(() => ({ amountToChargeCents: 13100, expectedFeeCents: 0, supplementalFeeCents: 0, percentageBasisPoints: 230, fixedFeeCents: 25, feeProfileId: "FP" })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    church: { findUnique: vi.fn() },
    givingLink: { findUnique: vi.fn(), update: vi.fn() },
    wgcCheckout: { findUnique: vi.fn(), create: vi.fn() },
    payment: { create: vi.fn() },
    finixTransfer: { upsert: vi.fn() },
  },
}));
vi.mock("@/lib/finix/sync/syncPaymentInstruments", () => ({ syncPaymentInstrument: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/finix/client", () => ({ finixClient: { createBuyerIdentity: vi.fn(), createPaymentInstrument: vi.fn(), createTransfer: vi.fn() } }));
vi.mock("@/lib/finix/linkInstrumentToMerchant", () => ({ linkBankInstrumentToMerchant: vi.fn() }));
vi.mock("@/lib/billing/paymentRouting", () => ({ resolveProcessingMerchant: vi.fn(async () => ({ merchantId: "MU1" })), buildIdempotencyKey: () => "key" }));
vi.mock("@/lib/donors/resolveOrCreateDonor", () => ({ resolveOrCreateDonor: vi.fn(async () => ({ id: "donor-1" })) }));
vi.mock("@/lib/giving/generateReceipt", () => ({ sendDonationReceipt: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/email", () => ({ sendWgcAdminEmail: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../orderService", () => ({
  priceCartServerSide: vi.fn(async () => ({ items: [{ quantity: 1, productName: "T-Shirt", variantName: "M" }], subtotal: 2500 })),
  getShippingQuote: vi.fn(async () => ({ options: [{ id: "std", rate: 600 }] })),
  createMerchandiseOrder: vi.fn(async () => ({ id: "order-1" })),
}));

import { prisma } from "@/lib/prisma";
import { finixClient } from "@/lib/finix/client";
import { sendDonationReceipt } from "@/lib/giving/generateReceipt";
import { sendWgcAdminEmail } from "@/lib/email";
import { createMerchandiseOrder } from "../orderService";
import { processCombinedCheckout } from "../checkoutService";

const input = {
  churchId: "church-a",
  givingLinkId: "link-1",
  clientAttemptId: "attempt-1",
  donationAmountCents: 10000,
  cartItems: [{ variantId: "v1", quantity: 1 }],
  shippingOptionId: "std",
  address: { addressLine1: "1 Main", city: "Austin", state: "TX", postalCode: "78701", country: "USA" },
  donor: { name: "Test Donor", email: "donor@example.com" },
  token: "tok",
  fraudSessionId: "fs",
};

describe("merchandise checkout when Finix answers UNKNOWN", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.church.findUnique).mockResolvedValue({ id: "church-a", finixMerchantId: "MU1", name: "Grace Church" } as never);
    vi.mocked(prisma.givingLink.findUnique).mockResolvedValue({ id: "link-1", churchId: "church-a", merchandiseEnabled: true } as never);
    vi.mocked(prisma.wgcCheckout.findUnique).mockResolvedValue(null as never);
    vi.mocked(prisma.wgcCheckout.create).mockImplementation((async ({ data }: any) => ({ id: "checkout-1", ...data })) as never);
    vi.mocked(prisma.payment.create).mockResolvedValue({ id: "payment-1" } as never);
    vi.mocked(finixClient.createBuyerIdentity).mockResolvedValue({ id: "ID1" } as never);
    vi.mocked(finixClient.createPaymentInstrument).mockResolvedValue({ id: "PI1" } as never);
  });

  it("records the charge so it can be settled later, without an order, receipt or collected total", async () => {
    vi.mocked(finixClient.createTransfer).mockResolvedValue({ id: "TR1", state: "UNKNOWN" } as never);
    const checkout = await processCombinedCheckout(input);

    expect(checkout.paymentStatus).toBe("UNKNOWN");
    expect((vi.mocked(prisma.finixTransfer.upsert).mock.calls[0][0] as any).create.state).toBe("UNKNOWN");
    expect((vi.mocked(prisma.payment.create).mock.calls[0][0] as any).data.status).toBe("UNKNOWN");
    expect(createMerchandiseOrder).not.toHaveBeenCalled();
    expect(sendDonationReceipt).not.toHaveBeenCalled();
    expect((vi.mocked(prisma.givingLink.update).mock.calls[0][0] as any).data).not.toHaveProperty("totalCollectedCents");
    expect(sendWgcAdminEmail).toHaveBeenCalledTimes(1);
  });

  it("still rejects a real FAILED charge and writes nothing", async () => {
    vi.mocked(finixClient.createTransfer).mockResolvedValue({ id: "TR1", state: "FAILED" } as never);
    await expect(processCombinedCheckout(input)).rejects.toThrow("Payment was not successful. No order was created.");
    expect(prisma.payment.create).not.toHaveBeenCalled();
    expect(prisma.wgcCheckout.create).not.toHaveBeenCalled();
  });
});
