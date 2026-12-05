import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import QuickBooksConnectionCard from "@/components/merchant/QuickBooksConnectionCard";
import { requireOrganizationSettingsPage } from "@/lib/auth/pageAccess";

export default async function QuickBooksIntegrationPage() {
  await requireOrganizationSettingsPage();
  return (
    <div>
      <Link href="/merchant/settings/integrations" className="text-sm text-blue-600 hover:underline flex items-center gap-1 mb-4">
        <ArrowLeft className="w-4 h-4" /> Integrations
      </Link>
      <QuickBooksConnectionCard />
    </div>
  );
}
