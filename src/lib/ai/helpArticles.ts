/**
 * "How do I" answers for the assistant, written from what the screens actually
 * do. Plain text, no customer data. When a screen changes, change its article.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MerchantAuthContext } from "@/lib/auth/requireMerchantSession";
import { hasPermission } from "@/lib/auth/permissions";
import type { PermissionKey } from "@/lib/auth/roles";
import { ToolInputError } from "./actionTools";

interface Article {
  /** What the article answers, shown to the model so it can pick one. */
  about: string;
  screen: string;
  permission?: PermissionKey;
  text: string;
}

export const HELP_ARTICLES: Record<string, Article> = {
  refunds: {
    about: "refund a payment, fully or partly",
    screen: "/merchant/transactions/payments",
    permission: "canIssueRefunds",
    text: `1. Open Payments and open the payment.
2. Press Issue Refund.
3. Check the Refund Amount. It starts at the most that can still be refunded; lower it for a partial refund.
4. Press Confirm Refund.
You may be asked to sign in again first. If it says the refund is being confirmed, do not issue it again; check back in a few minutes. Sent refunds are listed under Refunds.`,
  },
  receipts: {
    about: "send, resend or download a payment receipt, and choose what receipts show",
    screen: "/merchant/transactions/payments",
    text: `1. Open Payments and open the payment.
2. Use Email receipt to send it to an email address, or Open or download PDF.
What receipts show (address, phone, EIN, fund, last four digits and more) is set by the owner or an admin in Settings, under receipts.`,
  },
  take_payment: {
    about: "charge a card or bank account for someone in person or on the phone",
    screen: "/merchant/transactions/payments?takePayment=1",
    text: `1. Open Take a Payment.
2. Enter the amount, the person's name, the fund, and choose Card or Bank Account.
3. Say whether goods or services were provided. If they were, describe them and give the fair market value.
4. Press Continue to Review, check everything, tick the confirmation and submit.
Type card or bank details only into that payment form, never into this chat.`,
  },
  recurring_gifts: {
    about: "change the amount or frequency of a recurring gift, cancel it, or fix a failing card",
    screen: "/merchant/recurring-donors",
    permission: "canManageRecurring",
    text: `1. Open Recurring Donors (or Subscriptions) and open the recurring gift.
2. Choose Update Amount, Update Frequency, Send Payment Update Link or Cancel.
Changing the amount or frequency cancels the old schedule and creates a new one.
Send Payment Update Link emails the donor a link to replace their card or bank account.
Cancel asks for an optional reason, then Confirm Cancel.`,
  },
  giving_links: {
    about: "create, edit, share, turn off or get a QR code for a giving link",
    screen: "/merchant/giving-links",
    text: `To make one: press Create Giving Link, or ask me to prepare it.
For an existing link, use its menu on the Giving Links screen: View Details, Share Link, Copy Link, Open Public Page, Edit, Duplicate, Activate, Deactivate or Archive.
Share Link lets you copy the link, email or text it, and download or print the QR code.`,
  },
  cash_check_gifts: {
    about: "record a cash, check or outside gift, or import many of them",
    screen: "/merchant/donations/external",
    permission: "canCreateExternalDonation",
    text: `Ask me to record one, such as "add a $50 cash gift from Ann", or do it yourself:
1. Open External Donations and press Add External Donation.
2. Choose the donor, amount, date and payment method, then add details such as the check number and the fund, and save.
These record money you already received; nothing is charged.
To bring in many at once, use Import Donations. Never enter full card or bank account numbers.`,
  },
  year_end_statements: {
    about: "year-end giving statements for one donor or for everyone",
    screen: "/merchant/donors",
    text: `For one donor: open Donors, open the donor and press Generate Year-End Statement.
For everyone: open Donors, then Annual Statements, pick the year, press Generate for All Eligible, check any marked Needs Review or Missing, then select donors and press Send to Selected.
Generated statements can also be downloaded as a print-ready PDF for mailing.`,
  },
  donors: {
    about: "add or edit a donor, add a note, merge possible duplicate donors",
    screen: "/merchant/donors",
    text: `Open Donors. Press Add Donor for a new one, or open a donor to see their giving history and edit their details.
Possible duplicates are reviewed from the matches page linked on the Donors screen.
I can also prepare a note for a donor if you tell me who and what.`,
  },
  team: {
    about: "invite someone, change a role, resend or withdraw an invitation",
    screen: "/merchant/settings/team",
    permission: "canManageTeam",
    text: `1. Open Settings, then Team.
2. Enter their email, choose a role (or Door check-in only) and press Invite Team Member. Some organizations set a passcode instead, with Add Team Member.
In the list you can change a role, Resend an invitation or Withdraw it. The primary owner cannot be changed there.`,
  },
  disputes: {
    about: "respond to a dispute or chargeback",
    screen: "/merchant/disputes",
    text: `1. Open Disputes and open the dispute. Note the Evidence Due date; after it passes you can no longer respond.
2. Upload your evidence: JPG, PNG or PDF, up to 1MB each.
3. Submit it. Submitting locks the evidence, so add everything first.
The card or bank network decides the result.`,
  },
  bank_returns: {
    about: "a bank (ACH) payment that was returned or bounced",
    screen: "/merchant/transactions/bank-returns",
    text: `A bank return means the donor's bank sent the payment back, so that money was not received. Returned payments are listed under Bank Returns. Contact the donor if you want them to give again.`,
  },
  deposits: {
    about: "where money went, which payments are in a bank deposit",
    screen: "/merchant/deposits",
    text: `Open Deposits and open a deposit to see its destination bank, the settlements linked to it and the payments inside. Deposits and Settlements are visible to owners and admins. If an expected deposit is missing, ask Support.`,
  },
  reports: {
    about: "reports, exports to PDF, CSV or Excel, totals by giving link, who stopped giving",
    screen: "/merchant/reporting",
    text: `Ask me for a donor, annual, recurring or lapsed donor report and I will give you a button to download it as Excel or CSV (if your role can export reports). I can also make a giving link report showing what each link has collected, for all time or a period such as last month or 2026, and the donors who gave through it (one line per email address): a separate PDF for each link (in one ZIP file), one combined PDF, Excel or CSV. Ask for one link by name to get only that one. Press View on any report to look at it before you download. To choose columns and filters or to save a report, open Reporting. I can also answer quick questions here, such as totals for a period, one donor's giving, or who has not given lately.`,
  },
  fees: {
    about: "what card, bank, monthly, dispute and return fees cost",
    screen: "/merchant/support",
    text: `Standard published fees: cards 2.3% + $0.25; American Express 3.5% + $0.25; bank (ACH) gifts $0.25; $10 per month per active merchant; disputes $15 each; bank returns $4 each.
For organizations approved on or after December 6, 2026, an ACH gift of $100 or more where the donor chooses to cover the fee costs $3.00 instead of $0.25.
Your organization's own agreement may differ. The full schedule is on the public Fee Schedule page; ask Support to confirm your rates.`,
  },
};

export const HELP_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "read_help",
    description: `Read the platform's help article before answering any "how do I", "where is", or "what does it cost" question. Topics:\n${Object.entries(HELP_ARTICLES)
      .map(([id, a]) => `${id}: ${a.about}`)
      .join("\n")}`,
    input_schema: {
      type: "object",
      properties: { topic: { type: "string", enum: Object.keys(HELP_ARTICLES) } },
      required: ["topic"],
    },
  },
];

export function isHelpTool(name: string): boolean {
  return name === "read_help";
}

export function readHelp(auth: MerchantAuthContext, input: unknown) {
  const topic = (input as { topic?: unknown } | null)?.topic;
  if (typeof topic !== "string" || !Object.hasOwn(HELP_ARTICLES, topic)) throw new ToolInputError("There is no help article for that.");
  const { screen, permission, text } = HELP_ARTICLES[topic];
  const blocked = permission && !hasPermission(auth, permission);
  return {
    article: text,
    screen,
    ...(blocked ? { access: "This user's role cannot do this. Say so and tell them to ask an owner or admin." } : {}),
  };
}

/** Every article that points at a screen, so offering its button always brings the steps with it. */
export function helpForScreen(auth: MerchantAuthContext, screen: string) {
  return Object.entries(HELP_ARTICLES)
    .filter(([, a]) => a.screen === screen)
    .map(([topic]) => readHelp(auth, { topic }));
}
