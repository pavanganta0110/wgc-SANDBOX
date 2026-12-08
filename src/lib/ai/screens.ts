/**
 * Screens the assistant can send someone to. This is how it helps with every
 * task it must not do itself (money, bank, team, billing). Each page enforces
 * its own access; the checks here only avoid offering a link that would bounce.
 */
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import type { PermissionKey } from "@/lib/auth/roles";

interface Screen {
  href: string;
  name: string;
  tasks: string;
  orgOnly?: boolean;
  permission?: PermissionKey;
}

const SCREENS: Screen[] = [
  { href: "/merchant/dashboard", name: "Home", tasks: "overview of the organization" },
  { href: "/merchant/insights", name: "Insights", tasks: "charts and trends" },
  { href: "/merchant/reporting", name: "Reporting", tasks: "build, save and export donor, annual, recurring and lapsed reports" },
  { href: "/merchant/transactions/payments", name: "Payments", tasks: "find a payment, see or resend a receipt, refund a payment" },
  { href: "/merchant/transactions/payments?takePayment=1", name: "Take a Payment", tasks: "charge a card or bank account for someone" },
  { href: "/merchant/transactions/refunds", name: "Refunds", tasks: "see refunds" },
  { href: "/merchant/transactions/bank-returns", name: "Bank Returns", tasks: "see returned bank payments" },
  { href: "/merchant/disputes", name: "Disputes", tasks: "respond to chargebacks" },
  { href: "/merchant/settlements", name: "Settlements", tasks: "see settlements", orgOnly: true },
  { href: "/merchant/deposits", name: "Deposits", tasks: "see money deposited to the bank", orgOnly: true },
  { href: "/merchant/recurring-donors", name: "Recurring Donors", tasks: "view, change or cancel recurring gifts" },
  { href: "/merchant/subscriptions", name: "Subscriptions", tasks: "manage payment subscriptions" },
  { href: "/merchant/donors", name: "Donors", tasks: "add, import, edit or merge donors, donor history, year-end statements" },
  { href: "/merchant/giving-links", name: "Giving Links", tasks: "edit, share, disable or get the QR code of a giving link" },
  { href: "/merchant/funds", name: "Funds", tasks: "edit or archive funds", permission: "canViewDonors" },
  { href: "/merchant/giving-campaigns", name: "Giving Campaigns", tasks: "email or text donors and see campaign results", orgOnly: true },
  { href: "/merchant/donations/external", name: "External Donations", tasks: "record cash or check gifts" },
  { href: "/merchant/pledges", name: "Pledges", tasks: "record and track pledges" },
  { href: "/merchant/campaigns", name: "Fundraising Campaigns", tasks: "set up fundraising campaigns and teams", permission: "canViewFundraisingCampaigns" },
  { href: "/merchant/events", name: "Events", tasks: "create events and see registrations", permission: "canViewEvents" },
  { href: "/merchant/auctions", name: "Auctions", tasks: "run auctions", permission: "canViewEvents" },
  { href: "/merchant/text-to-give", name: "Text to Give", tasks: "set up giving by text" },
  { href: "/merchant/invoices", name: "Invoices", tasks: "create and send invoices" },
  { href: "/merchant/merchandise", name: "Merchandise", tasks: "manage products and orders" },
  { href: "/merchant/migrations", name: "Migration Center", tasks: "move data from another system", orgOnly: true },
  { href: "/merchant/compliance", name: "Compliance", tasks: "complete compliance forms", orgOnly: true },
  { href: "/merchant/settings/team", name: "Team", tasks: "invite or remove team members and change roles", orgOnly: true },
  { href: "/merchant/settings", name: "Settings", tasks: "organization settings, bank account, branding, receipts, integrations", orgOnly: true },
  { href: "/merchant/subscription", name: "Billing Plan", tasks: "the organization's WGC plan and invoices", orgOnly: true },
  { href: "/merchant/support", name: "Support", tasks: "ask WGC for help" },
];

/** `embeddedMenu` is a partner frame's allow-list; null means no limit. */
export function screensFor(auth: MerchantAuthContext, embeddedMenu: string[] | null = null): Screen[] {
  const orgLevel = auth.role === "owner" || auth.role === "admin";
  return SCREENS.filter(
    (s) => (!s.orgOnly || orgLevel) && (!s.permission || hasPermission(auth, s.permission)) && (!embeddedMenu || embeddedMenu.includes(s.href)),
  );
}
