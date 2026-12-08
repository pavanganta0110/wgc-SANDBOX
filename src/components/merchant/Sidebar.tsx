"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  LineChart,
  ArrowLeftRight,
  ShieldAlert,
  Landmark,
  PiggyBank,
  Users,
  HeartHandshake,
  Repeat,
  RefreshCw,
  CreditCard,
  Settings,
  LifeBuoy,
  Building2,
  ShieldCheck,
  FileText,
  ShoppingBag,
  BarChart3,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  HandCoins,
  Target,
  Mail,
  Send,
  Megaphone,
  UploadCloud,
  MessageSquare,
  CalendarDays,
  Gavel,
  PlusCircle,
  Layers,
  GraduationCap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import GatewayIcon from "@/components/ui/GatewayIcon";
import { toPaymentWording } from "@/lib/settings/paymentMode";
import { NAV_CHILD_LIST, NAV_SECTION_LABEL, navChild, navIconTile, navRow } from "./navStyles";

export interface NavItem {
  name: string;
  href: string;
  icon: typeof LayoutDashboard;
  children?: { name: string; href: string }[];
  /** Sections that are organization-level only — hidden for FUNDRAISER/VIEWER,
   * matching the API-level access policy (they're denied server-side either way;
   * this just keeps the nav from showing a link that always 404s/401s for them). */
  organizationOnly?: boolean;
  /** Group header rendered above this item whenever it differs from the
   * previous visible item's section — keeps the 20+ item nav scannable
   * instead of one long undifferentiated list. */
  section: "Overview" | "Money" | "Giving" | "Back Office" | "Organization";
  /** Shown only when the signed-in user has this access (see NavAccess). The
   * page and API enforce it either way; this keeps the nav from showing a
   * link that just bounces the user back to Home. */
  access?: keyof NavAccess;
}

/** Per-user access the layout resolves server-side and passes to the nav. */
export interface NavAccess {
  canViewEvents: boolean;
  canViewFundraisingCampaigns: boolean;
  /** Mirrors the take-payment API: every role except VIEWER. */
  canTakePayment: boolean;
  canViewFunds: boolean;
  /** Student Giving is switched on for this organization and the user can see donors. */
  canViewStudents: boolean;
  canViewEmailLogs: boolean;
  /** Sandbox AI chat is switched on and the user can see donors. */
  canAskAi?: boolean;
  /** False for an organization that is billed through a partner: it has no WGC plan to show. */
  canViewBillingPlan: boolean;
  /** Inside a partner's frame: the links the partner chose to show. Absent or null shows everything. */
  embeddedMenu?: string[] | null;
  /** Payment-processor mode: nav labels use payer/payment wording instead of donor/giving. */
  paymentMode?: boolean;
}

/** Shared by the desktop and mobile sidebars. */
export function visibleNavItems(role: string | undefined, access?: NavAccess): NavItem[] {
  const isOrgLevelRole = role === "owner" || role === "admin" || role === "church_admin" || !role;
  const items = NAV_ITEMS.filter((item) => {
    if (item.organizationOnly && !isOrgLevelRole) return false;
    if (item.access && access && !access[item.access]) return false;
    // The AI chat is opt-in: without an explicit grant it is never listed.
    if (item.access === "canAskAi" && !access?.canAskAi) return false;
    if (access?.embeddedMenu && !access.embeddedMenu.includes(item.href)) return false;
    return true;
  });
  if (!access?.paymentMode) return items;
  // Wording only — same links, same order, same access rules.
  return items.map((item) => ({
    ...item,
    name: toPaymentWording(item.name),
    section: toPaymentWording(item.section) as NavItem["section"],
    children: item.children?.map((child) => ({ ...child, name: toPaymentWording(child.name) })),
  }));
}

export const NAV_ITEMS: NavItem[] = [
  { name: "Home", href: "/merchant/dashboard", icon: LayoutDashboard, section: "Overview" },
  { name: "Insights", href: "/merchant/insights", icon: LineChart, section: "Overview" },
  { name: "Ask WGC", href: "/merchant/ask", icon: MessageSquare, section: "Overview", access: "canAskAi" },
  {
    name: "Reporting",
    href: "/merchant/reporting",
    icon: BarChart3,
    section: "Overview",
    children: [
      { name: "Overview", href: "/merchant/reporting" },
      { name: "Donor Report", href: "/merchant/reporting/donors" },
      { name: "Annual Giving", href: "/merchant/reporting/annual" },
      { name: "Recurring Giving", href: "/merchant/reporting/recurring" },
      { name: "Lapsed Donors", href: "/merchant/reporting/lapsed" },
      { name: "Saved Reports", href: "/merchant/reporting/saved" },
    ],
  },
  {
    name: "Transactions",
    href: "/merchant/transactions",
    icon: ArrowLeftRight,
    section: "Money",
    children: [
      { name: "Payments", href: "/merchant/transactions/payments" },
      { name: "Authorizations", href: "/merchant/transactions/authorizations" },
      { name: "Refunds", href: "/merchant/transactions/refunds" },
      { name: "Bank Returns", href: "/merchant/transactions/bank-returns" },
    ],
  },
  { name: "Disputes", href: "/merchant/disputes", icon: ShieldAlert, section: "Money" },
  { name: "Settlements", href: "/merchant/settlements", icon: Landmark, organizationOnly: true, section: "Money" },
  { name: "Deposits", href: "/merchant/deposits", icon: PiggyBank, organizationOnly: true, section: "Money" },
  {
    name: "Recurring Donors",
    href: "/merchant/recurring-donors",
    icon: Repeat,
    section: "Money",
    children: [
      { name: "All Recurring Donors", href: "/merchant/recurring-donors" },
      { name: "Recovery", href: "/merchant/recurring-giving/recovery" },
    ],
  },
  { name: "Subscriptions", href: "/merchant/subscriptions", icon: RefreshCw, section: "Money" },
  {
    name: "Take a Payment",
    href: "/merchant/transactions/payments?takePayment=1",
    icon: PlusCircle,
    section: "Giving",
    access: "canTakePayment",
  },
  { name: "Donors", href: "/merchant/donors", icon: Users, section: "Giving" },
  { name: "Giving Links", href: "/merchant/giving-links", icon: HeartHandshake, section: "Giving" },
  {
    name: "Students",
    href: "/merchant/students",
    icon: GraduationCap,
    section: "Giving",
    access: "canViewStudents",
    children: [
      { name: "All Students", href: "/merchant/students" },
      { name: "Unallocated Gifts", href: "/merchant/students/unallocated" },
    ],
  },
  { name: "Funds", href: "/merchant/funds", icon: Layers, section: "Giving", access: "canViewFunds" },
  { name: "Giving Campaigns", href: "/merchant/giving-campaigns", icon: Send, organizationOnly: true, section: "Giving" },
  { name: "External Donations", href: "/merchant/donations/external", icon: HandCoins, section: "Giving" },
  {
    name: "Pledges",
    href: "/merchant/pledges",
    icon: Target,
    section: "Giving",
    children: [
      { name: "All Pledges", href: "/merchant/pledges" },
      { name: "Campaigns", href: "/merchant/pledge-campaigns" },
    ],
  },
  { name: "Fundraising Campaigns", href: "/merchant/campaigns", icon: Megaphone, section: "Giving", access: "canViewFundraisingCampaigns" },
  { name: "Events", href: "/merchant/events", icon: CalendarDays, section: "Giving", access: "canViewEvents" },
  { name: "Auctions", href: "/merchant/auctions", icon: Gavel, section: "Giving", access: "canViewEvents" },
  { name: "Text to Give", href: "/merchant/text-to-give", icon: MessageSquare, section: "Giving" },
  { name: "Migration Center", href: "/merchant/migrations", icon: UploadCloud, organizationOnly: true, section: "Giving" },
  {
    name: "Invoices",
    href: "/merchant/invoices",
    icon: FileText,
    section: "Back Office",
    children: [
      { name: "All Invoices", href: "/merchant/invoices" },
      { name: "Clients", href: "/merchant/clients" },
    ],
  },
  {
    name: "Merchandise",
    href: "/merchant/merchandise",
    icon: ShoppingBag,
    section: "Back Office",
    children: [
      { name: "Products", href: "/merchant/merchandise" },
      { name: "Orders", href: "/merchant/merchandise/orders" },
    ],
  },
  { name: "Email Logs", href: "/merchant/email-logs", icon: Mail, section: "Back Office", access: "canViewEmailLogs" },
  { name: "Billing Plan", href: "/merchant/subscription", icon: CreditCard, organizationOnly: true, section: "Organization", access: "canViewBillingPlan" },
  { name: "Compliance", href: "/merchant/compliance", icon: ShieldCheck, organizationOnly: true, section: "Organization" },
  { name: "Team", href: "/merchant/settings/team", icon: Users, organizationOnly: true, section: "Organization" },
  { name: "Settings", href: "/merchant/settings", icon: Settings, organizationOnly: true, section: "Organization" },
  { name: "Support", href: "/merchant/support", icon: LifeBuoy, section: "Organization" },
  { name: "Company", href: "/merchant/organization", icon: Building2, organizationOnly: true, section: "Organization" },
];

const STORAGE_KEY = "wgc_merchant_sidebar_collapsed";

export default function Sidebar({ role, access }: { role?: string; access?: NavAccess } = {}) {
  const pathname = usePathname();
  // Role navigation: FUNDRAISER/VIEWER get only their own links,
  // transactions, donors, and recurring gifts — organization-level
  // sections (settlements, deposits, disputes, billing, compliance,
  // settings, company) are hidden rather than shown-but-denied, as are
  // sections the user's permissions don't cover.
  const visibleItems = visibleNavItems(role, access);
  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "true") setCollapsed(true);
  }, []);

  useEffect(() => {
    const activeGroup = visibleItems.find((item) =>
      item.children?.some((child) => pathname === child.href)
    );
    if (activeGroup) {
      setOpenGroups((prev) => ({ ...prev, [activeGroup.name]: true }));
    }
  }, [pathname]);

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEY, String(next));
      return next;
    });
  };

  const toggleGroup = (name: string) => {
    setOpenGroups((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <aside
      className={cn(
        "sticky top-[var(--wgc-pinned-top,0px)] hidden h-[calc(100vh-var(--wgc-pinned-top,0px))] shrink-0 self-start overflow-y-auto border-r border-slate-200/70 bg-white px-3 pb-8 pt-5 transition-all [scrollbar-width:thin] md:block",
        collapsed ? "w-20" : "w-64"
      )}
    >
      <div className={cn("mb-2 flex items-center border-b border-slate-100 pb-4", collapsed ? "flex-col gap-3" : "justify-between gap-2 pl-2")}>
        <Link href="/merchant/dashboard" className="flex items-center gap-2.5 shrink-0">
          <GatewayIcon className="h-8 w-auto shrink-0" />
          {!collapsed && (
            <div className="flex flex-col leading-none">
              <span className="font-serif text-base font-bold text-wgc-navy-950">WGC</span>
              <span className="text-[9px] uppercase font-mono tracking-widest text-wgc-navy-400 mt-0.5">Payments</span>
            </div>
          )}
        </Link>
        <button
          onClick={toggle}
          title={collapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          aria-label={collapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          className="rounded-lg p-2 text-slate-400 outline-none transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      <nav aria-label="Main" className="space-y-0.5">
        {visibleItems.map((item, index) => {
          const Icon = item.icon;
          const showSectionHeader = index === 0 || visibleItems[index - 1].section !== item.section;
          const sectionHeader =
            showSectionHeader &&
            (collapsed ? (
              index > 0 && <div aria-hidden className="mx-3 my-2 border-t border-slate-100" />
            ) : (
              <p className={NAV_SECTION_LABEL}>{item.section}</p>
            ));

          if (item.children) {
            const isGroupActive = item.children.some((child) => pathname === child.href);
            const isOpen = collapsed ? false : (openGroups[item.name] ?? isGroupActive);

            return (
              <div key={item.name}>
                {sectionHeader}
                <button
                  onClick={() => toggleGroup(item.name)}
                  title={collapsed ? item.name : undefined}
                  aria-expanded={isOpen}
                  aria-controls={`nav-group-${item.name}`}
                  className={cn(navRow(isGroupActive), collapsed && "justify-center")}
                >
                  <span className={navIconTile(isGroupActive)}>
                    <Icon className="w-4 h-4" />
                  </span>
                  {!collapsed && (
                    <>
                      <span className="flex-grow text-left">{item.name}</span>
                      <ChevronDown
                        className={cn("mr-1 w-4 h-4 opacity-50 transition-transform", isOpen && "rotate-180")}
                      />
                    </>
                  )}
                </button>
                {!collapsed && isOpen && (
                  <div id={`nav-group-${item.name}`} className={NAV_CHILD_LIST}>
                    {item.children.map((child) => {
                      const isActive = pathname === child.href;
                      return (
                        <Link
                          key={child.href}
                          href={child.href}
                          prefetch={false}
                          aria-current={isActive ? "page" : undefined}
                          className={cn(navChild(isActive), "py-1.5")}
                        >
                          {child.name}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          const isActive = pathname === item.href;
          return (
            <div key={item.href}>
              {sectionHeader}
              <Link
                href={item.href}
                title={collapsed ? item.name : undefined}
                prefetch={false}
                aria-current={isActive ? "page" : undefined}
                className={cn(navRow(isActive), collapsed && "justify-center")}
              >
                <span className={navIconTile(isActive)}>
                  <Icon className="w-4 h-4" />
                </span>
                {!collapsed && item.name}
              </Link>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
