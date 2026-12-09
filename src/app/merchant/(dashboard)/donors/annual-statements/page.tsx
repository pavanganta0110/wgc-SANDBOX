import { redirect } from "next/navigation";
import AnnualStatementsClient from "@/components/merchant/AnnualStatementsClient";
import { requireMerchantSession } from "@/lib/auth/requireMerchantSession";
import { seesWholeOrganization } from "@/lib/auth/ownRecords";

export default async function AnnualStatementsPage() {
  // Statements cover the whole organization.
  if (!(await seesWholeOrganization(await requireMerchantSession()))) redirect("/merchant/donors");
  return <AnnualStatementsClient />;
}
