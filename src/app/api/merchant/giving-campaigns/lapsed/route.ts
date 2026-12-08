import { NextResponse } from "next/server";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { requirePermission } from "@/lib/auth/permissions";
import { isAuthError } from "@/lib/auth/errors";
import { queryLapsedDonorReport } from "@/lib/reporting/lapsedReport";
import { DEFAULT_SOURCE_TOGGLES, MAX_AGGREGATED_DONORS } from "@/lib/reporting/types";

/**
 * GET ?days=90: the donors with no gift in that many days who have an email, for ticking in the campaign composer.
 * The same list as the lapsed donor report, limited to what this user may see. Nothing is sent from here.
 */
export async function GET(req: Request) {
  let auth;
  try {
    auth = await requireMerchantSession();
    requirePermission(auth, "canViewDonors");
  } catch (err) {
    if (isAuthError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }

  const days = Number(new URL(req.url).searchParams.get("days"));
  if (!Number.isInteger(days) || days < 30 || days > 1095) return NextResponse.json({ error: "Choose between 30 and 1095 days." }, { status: 400 });

  const report = await queryLapsedDonorReport(auth, days, {
    sources: DEFAULT_SOURCE_TOGGLES,
    amountCalculation: "NET",
    columns: ["donorName"],
    sortBy: "LIFETIME_GIVING",
    sortDirection: "desc",
    page: 1,
    pageSize: MAX_AGGREGATED_DONORS,
  });
  const donors = report.rows.filter((r) => r.email).map((r) => ({ id: r.donorId, name: r.donorName, email: r.email, phone: r.phone }));
  return NextResponse.json({ donors, withoutEmail: report.rows.length - donors.length, partial: report.truncated });
}
