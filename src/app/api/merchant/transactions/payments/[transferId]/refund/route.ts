import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { issueRefund, REFUND_CONFIRMING_MESSAGE } from "@/lib/payments/refunds";
import { checkRefundEligibility } from "@/lib/payments/refundEligibility";
import { toSafeErrorResponse } from "@/lib/utils/errorNormalizer";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { ownViewScope } from "@/lib/auth/pageAccess";
import { buildTransferRecordScope, resolveScopedUserId } from "@/lib/auth/scopes";
import { requireFullOrganizationContext } from "@/lib/auth/viewScope";
import { isAuthError } from "@/lib/auth/errors";
import { logDashboardAction } from "@/lib/dashboardAudit";
import { auditImpersonatedWrite } from "@/lib/auth/auditImpersonatedWrite";

export async function POST(req: Request, { params }: { params: Promise<{ transferId: string }> }) {
  let auth;
  try {
    auth = await requireMerchantSession();
    // Team-access Checkpoint 4 refund policy: OWNER can always refund;
    // ADMIN only with canIssueRefunds (override-only in the base matrix,
    // false by default); FUNDRAISER/VIEWER never, even for their own
    // attributed payments. A reporting viewScope must never independently
    // grant this — requirePermission resolves strictly from role +
    // permissionsJson, never from the view-scope cookie.
    requirePermission(auth, "canIssueRefunds");
    // Reauthentication gate — same pattern/window as bank-account changes
    // and settings/security/change-password. A refund moves real money
    // back out; a stolen session cookie alone shouldn't be sufficient,
    // and this also adds friction to an impersonating admin issuing one
    // (their own authTime, not the merchant's).
    const now = Math.floor(Date.now() / 1000);
    if (!auth.authTime || now - auth.authTime > 600) {
      return NextResponse.json({ error: "Reauthentication required. Please log in again to verify your identity.", reauthRequired: true }, { status: 403 });
    }
    // Refunding is a financial mutation, not a reporting action — blocked
    // while viewing another user's scope, same as team/bank/billing changes.
    await requireFullOrganizationContext(auth);
    await auditImpersonatedWrite(auth, req);
  } catch (err) {
    if (isAuthError(err)) return toSafeErrorResponse(err.message, err.status);
    throw err;
  }

  const { transferId } = await params;

  // Judged on the signed-in user's own access, not the view-as scope (which
  // was already refused above): a refund permission never widens whose
  // payments someone can reach.
  const recordScope = await buildTransferRecordScope(auth.churchId, resolveScopedUserId(auth, ownViewScope(auth)));

  const [transfer, refunds, bankReturns] = await Promise.all([
    prisma.finixTransfer.findFirst({
      where: { AND: [{ finixTransferId: transferId, churchId: auth.churchId }, recordScope] },
    }),
    prisma.finixRefundOrReversal.findMany({
      where: { finixOriginalTransferId: transferId, churchId: auth.churchId },
    }),
    prisma.bankReturn.findMany({
      where: { originalTransferId: transferId, churchId: auth.churchId },
    }),
  ]);

  if (!transfer) {
    return toSafeErrorResponse("This record could not be found.", 404);
  }

  const eligibility = checkRefundEligibility(transfer, refunds, bankReturns, auth.churchId);
  if (!eligibility.eligible) {
    return toSafeErrorResponse(eligibility.reason || "This transaction is not eligible for a refund.", 400);
  }

  const body = await req.json().catch(() => ({}));
  const amountCents = typeof body.amountCents === "number" ? Math.round(body.amountCents) : undefined;

  // Bound against the remaining refundable balance (original amount minus
  // prior SUCCEEDED/PENDING refunds, computed by checkRefundEligibility
  // above), not the original transfer.amountCents — otherwise a second
  // partial refund could request up to the full original amount again.
  if (amountCents != null && (amountCents <= 0 || amountCents > (eligibility.remainingCents ?? 0))) {
    return toSafeErrorResponse("The refund amount cannot exceed the remaining refundable balance.", 400);
  }

  try {
    const result = await issueRefund({
      churchId: auth.churchId,
      transfer: { finixTransferId: transferId, finixMerchantId: transfer.finixMerchantId, currency: transfer.currency },
      amountCents,
      requestedByEmail: auth.email ?? null,
      source: "wgc_merchant_dashboard",
      tags: { source: "wgc_merchant_dashboard", merchantId: transfer.finixMerchantId ?? "", churchId: auth.churchId },
      remainingCents: async (tx) => {
        const current = await tx.finixRefundOrReversal.findMany({ where: { finixOriginalTransferId: transferId, churchId: auth.churchId } });
        return checkRefundEligibility(transfer, current, bankReturns, auth.churchId).remainingCents ?? 0;
      },
    });

    // These two say exactly why, so the merchant does not try the same refund again blind.
    if (result.kind === "blocked") return NextResponse.json({ error: { code: "REFUND_BLOCKED", title: "Refund not issued", message: result.message } }, { status: result.status });
    if (result.kind === "refused") throw result.error;
    if (result.kind === "unconfirmed") {
      console.error(`Refund unconfirmed for transfer ${transferId}:`, result.error);
      return NextResponse.json({ error: { code: "REFUND_STATUS_UNCERTAIN", title: "Refund being confirmed", message: REFUND_CONFIRMING_MESSAGE }, retryable: false }, { status: 503 });
    }
    // A refund never touches Payment.attributedUserId — it is a distinct event on FinixRefundOrReversal, not a
    // rewrite of the original payment's attribution (see attributionSnapshot.ts's module comment).
    const reversalId = result.kind === "done" ? result.reversal.id : result.reversalId;
    const state = result.kind === "done" ? result.reversal.state : "PENDING";

    try {
      await logDashboardAction({
        churchId: auth.churchId,
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.rawRole,
        action: "payment.refund_issued",
        entityType: "Payment",
        entityId: transferId,
        // Safe metadata only — amount and status, never card/bank details.
        metadata: {
          reversalId,
          amountCents: result.amountCents,
          state: state ?? "PENDING",
          isPartial: amountCents != null && amountCents < (transfer.amountCents ?? 0),
        },
        req,
      });
    } catch (err) {
      // The refund has happened; a failed audit write must not make it look otherwise.
      console.error("Failed to log refund:", err);
    }

    return NextResponse.json({ success: true, reversalId, state });
  } catch (error: any) {
    console.error(`Refund failed for transfer ${transferId}:`, error);
    return toSafeErrorResponse(error, 400, {
      userId: auth.userId,
      organizationId: auth.churchId,
      route: `/api/merchant/transactions/payments/${transferId}/refund`,
      action: "CREATE_REFUND",
      resourceId: transferId,
    });
  }
}
