"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  EXTERNAL_PAYMENT_METHODS,
  EXTERNAL_PAYMENT_METHOD_LABELS,
  DIGITAL_PROVIDER_METHODS,
  type ExternalPaymentMethod,
} from "@/lib/donations/externalDonationTypes";
import DonorPicker from "@/components/merchant/DonorPicker";
import DonorMailingAddressSection, { EMPTY_DONOR_ADDRESS, type DonorAddressValue } from "@/components/merchant/DonorMailingAddressSection";
import type { AddressSource } from "@/lib/donors/donorAddress";
import { usePaymentWording } from "@/components/merchant/PaymentModeContext";

type DonorMode = "existing" | "new" | "anonymous" | "unmatched";
interface DonorHit {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
}

/** Per spec: cash suggests an envelope, a check is a check, everything else
 * defaults to staff manually asking/typing it in — the merchant can always
 * override via the section's own source dropdown. */
function defaultAddressSourceForMethod(method: ExternalPaymentMethod): AddressSource {
  if (method === "CASH") return "DONATION_ENVELOPE";
  if (method === "CHECK") return "CHECK";
  return "MERCHANT_MANUAL_ENTRY";
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export default function RecordExternalDonationForm() {
  const pw = usePaymentWording();
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);

  const [amount, setAmount] = useState("");
  const [donationDate, setDonationDate] = useState(todayISO());
  const [paymentMethod, setPaymentMethod] = useState<ExternalPaymentMethod>("CASH");
  const [otherPaymentMethodName, setOtherPaymentMethodName] = useState("");

  const [donorMode, setDonorMode] = useState<DonorMode>("existing");
  const [selectedDonor, setSelectedDonor] = useState<DonorHit | null>(null);
  const [donorName, setDonorName] = useState("");
  const [donorEmail, setDonorEmail] = useState("");
  const [donorPhone, setDonorPhone] = useState("");
  const [donorAddress, setDonorAddress] = useState<DonorAddressValue>(EMPTY_DONOR_ADDRESS);
  const [existingDonorAddress, setExistingDonorAddress] = useState<{ addressLine1: string | null; city: string | null; state: string | null; postalCode: string | null } | null | undefined>(undefined);

  const [includeInAnnualStatement, setIncludeInAnnualStatement] = useState(true);
  const [sendReceipt, setSendReceipt] = useState(false);
  const [receiptCc, setReceiptCc] = useState("");
  // A receipt needs a matched/new donor (not anonymous/unmatched) and at least
  // one address: the donor's own email or an extra one typed below.
  const donorHasEmail = donorMode === "new" ? Boolean(donorEmail) : donorMode === "existing" ? Boolean(selectedDonor?.email) : false;
  const canSendReceipt = (donorMode === "new" || donorMode === "existing") && (donorHasEmail || receiptCc.trim().length > 0);

  // Optional/common
  const [funds, setFunds] = useState<{ id: string; name: string; isActive: boolean }[] | null>(null);
  const [selectedFundId, setSelectedFundId] = useState("");
  const [fundName, setFundName] = useState("");
  // Student Giving (only shown when the organization has it turned on).
  const [studentOptions, setStudentOptions] = useState<{ enabled: boolean; term: string | null; students: { id: string; name: string }[] } | null>(null);
  const [studentId, setStudentId] = useState("");
  const [studentGivenFor, setStudentGivenFor] = useState<"SPONSOR" | "SELF">("SPONSOR");
  const [campaign, setCampaign] = useState("");
  const [givingPageLabel, setGivingPageLabel] = useState("");
  const [donationPurpose, setDonationPurpose] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [donorThankYouNote, setDonorThankYouNote] = useState("");

  // Link to a pledge / fundraising campaign — ties this offline gift back
  // into Pledges and Fundraising Campaigns reporting (ExternalDonation.
  // pledgeId / fundraisingCampaignId / campaignTeamId / campaignFundraiserId
  // in schema.prisma). Distinct from the free-text `campaign` label above,
  // which has no relation to any real campaign record.
  const [openPledges, setOpenPledges] = useState<{ id: string; campaignName: string; pledgeAmountCents: number; fulfilledAmountCents: number }[]>([]);
  const [selectedPledgeId, setSelectedPledgeId] = useState("");
  const [fundraisingCampaigns, setFundraisingCampaigns] = useState<{ id: string; name: string }[] | null>(null);
  const [selectedCampaignId, setSelectedCampaignId] = useState("");
  const [campaignTeams, setCampaignTeams] = useState<{ id: string; name: string }[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [campaignFundraisers, setCampaignFundraisers] = useState<{ id: string; displayName: string }[]>([]);
  const [selectedFundraiserId, setSelectedFundraiserId] = useState("");

  // Tax deductibility / goods & services
  const [isTaxDeductible, setIsTaxDeductible] = useState(true);
  const [deductibleAmountDiffers, setDeductibleAmountDiffers] = useState(false);
  const [deductibleAmount, setDeductibleAmount] = useState("");
  const [goodsOrServicesProvided, setGoodsOrServicesProvided] = useState(false);
  const [goodsOrServicesDescription, setGoodsOrServicesDescription] = useState("");
  const [goodsOrServicesValue, setGoodsOrServicesValue] = useState("");

  // Digital provider (Cash App / Zelle / Venmo / PayPal)
  const [externalTransactionId, setExternalTransactionId] = useState("");
  const [confirmationNumber, setConfirmationNumber] = useState("");
  const [providerFee, setProviderFee] = useState("");
  const [accountOrDestinationLabel, setAccountOrDestinationLabel] = useState("");

  // Check
  const [checkNumber, setCheckNumber] = useState("");
  const [checkDate, setCheckDate] = useState("");
  const [bankName, setBankName] = useState("");

  // External card terminal
  const [terminalOrProviderName, setTerminalOrProviderName] = useState("");
  const [lastFourDigits, setLastFourDigits] = useState("");
  const [cardType, setCardType] = useState("");

  // Bank transfer
  const [transferReference, setTransferReference] = useState("");
  const [bankOrAccountLabel, setBankOrAccountLabel] = useState("");

  const isDigitalProvider = DIGITAL_PROVIDER_METHODS.has(paymentMethod);
  const isCheck = paymentMethod === "CHECK";
  const isTerminal = paymentMethod === "EXTERNAL_CARD_TERMINAL";
  const isBankTransfer = paymentMethod === "BANK_TRANSFER";
  const isCash = paymentMethod === "CASH";

  useEffect(() => {
    setDonorAddress((prev) => ({ ...prev, source: defaultAddressSourceForMethod(paymentMethod) }));
  }, [paymentMethod]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/merchant/funds")
      .then((res) => (res.ok ? res.json() : { funds: [] }))
      .then((json) => {
        if (!cancelled) setFunds((json.funds || []).filter((f: { isActive: boolean }) => f.isActive));
      })
      .catch(() => {
        if (!cancelled) setFunds([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/merchant/students/options")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && json?.enabled) setStudentOptions(json);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (donorMode !== "existing" || !selectedDonor) {
      setExistingDonorAddress(undefined);
      return;
    }
    let cancelled = false;
    fetch(`/api/merchant/donors/${selectedDonor.id}/address`)
      .then((res) => (res.ok ? res.json() : { address: null }))
      .then((json) => {
        if (!cancelled) setExistingDonorAddress(json.address ?? null);
      })
      .catch(() => {
        if (!cancelled) setExistingDonorAddress(null);
      });
    return () => {
      cancelled = true;
    };
  }, [donorMode, selectedDonor]);

  // Open pledges for the selected donor — the candidate pool for "this
  // donation fulfills a pledge." Only meaningful for an existing, matched
  // donor; a brand-new or anonymous/unmatched donation has no pledge
  // history to look up yet.
  useEffect(() => {
    if (donorMode !== "existing" || !selectedDonor) {
      setOpenPledges([]);
      setSelectedPledgeId("");
      return;
    }
    let cancelled = false;
    fetch(`/api/merchant/pledges?donorId=${selectedDonor.id}`)
      .then((res) => (res.ok ? res.json() : { pledges: [] }))
      .then((json) => {
        if (cancelled) return;
        const open = (json.pledges || []).filter((p: { status: string }) => p.status === "PROMISED" || p.status === "PARTIALLY_FULFILLED");
        setOpenPledges(open);
      })
      .catch(() => {
        if (!cancelled) setOpenPledges([]);
      });
    return () => {
      cancelled = true;
    };
  }, [donorMode, selectedDonor]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/merchant/campaigns?status=ACTIVE")
      .then((res) => (res.ok ? res.json() : { campaigns: [] }))
      .then((json) => {
        if (!cancelled) setFundraisingCampaigns(json.campaigns || []);
      })
      .catch(() => {
        if (!cancelled) setFundraisingCampaigns([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Teams/fundraisers are scoped to whichever campaign is picked — reset
  // both (and whatever was selected within them) the moment the campaign
  // choice changes, so a leftover team/fundraiser id from a different
  // campaign can never be submitted alongside a new campaign selection.
  useEffect(() => {
    setSelectedTeamId("");
    setSelectedFundraiserId("");
    if (!selectedCampaignId) {
      setCampaignTeams([]);
      setCampaignFundraisers([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      fetch(`/api/merchant/campaigns/${selectedCampaignId}/teams`).then((res) => (res.ok ? res.json() : { teams: [] })),
      fetch(`/api/merchant/campaigns/${selectedCampaignId}/fundraisers`).then((res) => (res.ok ? res.json() : { fundraisers: [] })),
    ])
      .then(([teamsJson, fundraisersJson]) => {
        if (cancelled) return;
        setCampaignTeams(teamsJson.teams || []);
        setCampaignFundraisers(fundraisersJson.fundraisers || []);
      })
      .catch(() => {
        if (!cancelled) {
          setCampaignTeams([]);
          setCampaignFundraisers([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCampaignId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const donationAmountCents = Math.round((parseFloat(amount) || 0) * 100);
    if (donationAmountCents < 1) {
      toast.error(pw("Enter a donation amount"));
      return;
    }
    if (paymentMethod === "OTHER" && !otherPaymentMethodName.trim()) {
      toast.error("Enter a payment method name");
      return;
    }
    if (donorMode === "new" && !donorName.trim() && !donorEmail.trim() && !donorPhone.trim()) {
      toast.error(pw("Enter a donor name, email, or phone — or choose Anonymous / Unmatched"));
      return;
    }
    if (donorMode === "existing" && !selectedDonor) {
      toast.error(pw("Search for and select an existing donor, or switch to Add a new donor"));
      return;
    }
    const deductibleAmountCents = deductibleAmountDiffers && deductibleAmount ? Math.round(parseFloat(deductibleAmount) * 100) : undefined;
    if (typeof deductibleAmountCents === "number" && deductibleAmountCents > donationAmountCents) {
      toast.error(pw("Deductible amount cannot be greater than the donation amount"));
      return;
    }
    const goodsOrServicesValueCents = goodsOrServicesProvided && goodsOrServicesValue ? Math.round(parseFloat(goodsOrServicesValue) * 100) : undefined;
    if (typeof goodsOrServicesValueCents === "number" && goodsOrServicesValueCents > donationAmountCents) {
      toast.error(pw("Value of goods or services cannot be greater than the donation amount"));
      return;
    }

    setSubmitting(true);
    try {
      const body: Record<string, unknown> = {
        donationAmountCents,
        donationDate,
        paymentMethod,
        otherPaymentMethodName: paymentMethod === "OTHER" ? otherPaymentMethodName : undefined,
        donorMode,
        donorId: donorMode === "existing" ? selectedDonor?.id : undefined,
        donorName: donorMode === "new" ? donorName : undefined,
        donorEmail: donorMode === "new" ? donorEmail : undefined,
        donorPhone: donorMode === "new" ? donorPhone : undefined,
        isTaxDeductible,
        deductibleAmountCents,
        goodsOrServicesProvided,
        goodsOrServicesDescription: goodsOrServicesProvided ? goodsOrServicesDescription || undefined : undefined,
        goodsOrServicesValueCents,
        donorAddress: donorMode === "new" && donorAddress.addressLine1.trim() ? donorAddress : undefined,
        fundId: selectedFundId || undefined,
        fundName: selectedFundId ? funds?.find((f) => f.id === selectedFundId)?.name : fundName || undefined,
        studentId: studentId || undefined,
        studentGivenFor: studentId ? studentGivenFor : undefined,
        campaign: campaign || undefined,
        givingPageLabel: givingPageLabel || undefined,
        donationPurpose: donationPurpose || undefined,
        internalNote: internalNote || undefined,
        donorThankYouNote: donorThankYouNote || undefined,
        pledgeId: selectedPledgeId || undefined,
        fundraisingCampaignId: selectedCampaignId || undefined,
        campaignTeamId: selectedTeamId || undefined,
        campaignFundraiserId: selectedFundraiserId || undefined,
        includeInAnnualStatement,
        receiptAdditionalRecipients: sendReceipt ? receiptCc : undefined,
        sendReceipt: sendReceipt && canSendReceipt,
      };

      if (isDigitalProvider) {
        Object.assign(body, {
          externalTransactionId: externalTransactionId || undefined,
          confirmationNumber: confirmationNumber || undefined,
          providerFeeCents: providerFee ? Math.round(parseFloat(providerFee) * 100) : undefined,
          accountOrDestinationLabel: accountOrDestinationLabel || undefined,
        });
      } else if (isCheck) {
        Object.assign(body, {
          checkNumber: checkNumber || undefined,
          checkDate: checkDate || undefined,
          bankName: bankName || undefined,
        });
      } else if (isTerminal) {
        Object.assign(body, {
          terminalOrProviderName: terminalOrProviderName || undefined,
          externalTransactionId: externalTransactionId || undefined,
          lastFourDigits: lastFourDigits || undefined,
          cardType: cardType || undefined,
          providerFeeCents: providerFee ? Math.round(parseFloat(providerFee) * 100) : undefined,
        });
      } else if (isBankTransfer) {
        Object.assign(body, {
          externalTransactionId: transferReference || undefined,
          accountOrDestinationLabel: bankOrAccountLabel || undefined,
        });
      }

      const res = await fetch("/api/merchant/donations/external", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Could not save this donation");
        return;
      }
      if (json.possibleDuplicate) {
        toast(pw("Saved — heads up, this looks similar to another recent donation. Check the list to confirm it isn't a duplicate."), { icon: "⚠️" });
      } else {
        toast.success(pw("Donation recorded"));
      }
      router.push("/merchant/donations/external");
      router.refresh();
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl space-y-8">
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">{pw("Donation")}</h2>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">{pw("Donation amount")}</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="0.00"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">{pw("Donation date")}</label>
            <input
              type="date"
              required
              value={donationDate}
              onChange={(e) => setDonationDate(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Payment method</label>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as ExternalPaymentMethod)}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          >
            {EXTERNAL_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {EXTERNAL_PAYMENT_METHOD_LABELS[m]}
              </option>
            ))}
          </select>
        </div>
        {paymentMethod === "OTHER" && (
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Payment method name</label>
            <input
              required
              value={otherPaymentMethodName}
              onChange={(e) => setOtherPaymentMethodName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="e.g. GiveButter, org kiosk"
            />
          </div>
        )}
      </section>

      {isCash && (
        <section className="space-y-4 rounded-lg bg-slate-50 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cash details</h3>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Internal note</label>
            <textarea value={internalNote} onChange={(e) => setInternalNote(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" rows={2} />
          </div>
        </section>
      )}

      {isCheck && (
        <section className="space-y-4 rounded-lg bg-slate-50 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Check details</h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Check number</label>
              <input value={checkNumber} onChange={(e) => setCheckNumber(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Check date</label>
              <input type="date" value={checkDate} onChange={(e) => setCheckDate(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Bank name (optional)</label>
            <input value={bankName} onChange={(e) => setBankName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <p className="text-xs text-slate-400">Routing and account numbers are never stored.</p>
        </section>
      )}

      {isDigitalProvider && (
        <section className="space-y-4 rounded-lg bg-slate-50 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{EXTERNAL_PAYMENT_METHOD_LABELS[paymentMethod]} details</h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">External transaction ID</label>
              <input value={externalTransactionId} onChange={(e) => setExternalTransactionId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Confirmation number</label>
              <input value={confirmationNumber} onChange={(e) => setConfirmationNumber(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Provider fee (optional)</label>
              <input type="number" step="0.01" value={providerFee} onChange={(e) => setProviderFee(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="0.00" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Payment account label (optional)</label>
              <input value={accountOrDestinationLabel} onChange={(e) => setAccountOrDestinationLabel(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="e.g. Org CashApp" />
            </div>
          </div>
          <p className="text-xs text-slate-400">{pw("Never enter the donor's private login credentials.")}</p>
        </section>
      )}

      {isTerminal && (
        <section className="space-y-4 rounded-lg bg-slate-50 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">External card terminal details</h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Terminal or provider name</label>
              <input value={terminalOrProviderName} onChange={(e) => setTerminalOrProviderName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">External transaction ID</label>
              <input value={externalTransactionId} onChange={(e) => setExternalTransactionId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Last four digits (optional)</label>
              <input maxLength={4} value={lastFourDigits} onChange={(e) => setLastFourDigits(e.target.value.replace(/\D/g, ""))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Card type (optional)</label>
              <input value={cardType} onChange={(e) => setCardType(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="Visa, Mastercard..." />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Provider fee (optional)</label>
              <input type="number" step="0.01" value={providerFee} onChange={(e) => setProviderFee(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="0.00" />
            </div>
          </div>
          <p className="text-xs text-slate-400">Never store the full card number, expiration date, CVV, or magnetic-stripe data.</p>
        </section>
      )}

      {isBankTransfer && (
        <section className="space-y-4 rounded-lg bg-slate-50 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Bank transfer details</h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Transfer reference number</label>
              <input value={transferReference} onChange={(e) => setTransferReference(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Bank or account label (optional)</label>
              <input value={bankOrAccountLabel} onChange={(e) => setBankOrAccountLabel(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <p className="text-xs text-slate-400">Never store full bank account or routing information.</p>
        </section>
      )}

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">{pw("Donor")}</h2>
        <div className="flex flex-wrap gap-4 text-sm">
          {(["existing", "new", "anonymous", "unmatched"] as DonorMode[]).map((mode) => (
            <label key={mode} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="donorMode"
                checked={donorMode === mode}
                onChange={() => {
                  setDonorMode(mode);
                  if (mode !== "existing") setSelectedDonor(null);
                }}
              />
              {mode === "existing" ? pw("Select existing donor") : mode === "new" ? pw("Add a new donor") : mode === "anonymous" ? "Anonymous" : "I don't know yet"}
            </label>
          ))}
        </div>
        {donorMode === "existing" && (
          <>
            <DonorPicker selected={selectedDonor} onSelect={setSelectedDonor} onClear={() => setSelectedDonor(null)} />
            {selectedDonor && <DonorMailingAddressSection value={donorAddress} onChange={setDonorAddress} readOnlyPreview={existingDonorAddress} />}
          </>
        )}
        {donorMode === "new" && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <input placeholder={pw("Donor name")} value={donorName} onChange={(e) => setDonorName(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              <input placeholder={pw("Donor email (optional)")} value={donorEmail} onChange={(e) => setDonorEmail(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              <input placeholder={pw("Donor phone (optional)")} value={donorPhone} onChange={(e) => setDonorPhone(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <DonorMailingAddressSection value={donorAddress} onChange={setDonorAddress} />
          </>
        )}
        {donorMode === "unmatched" && (
          <p className="text-xs text-slate-500">{pw("This donation will show up under Unmatched External Donations until it's connected to a donor.")}</p>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Optional details</h2>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="ext-donation-fund" className="block text-xs font-medium text-slate-600 mb-1">
              Fund or purpose
            </label>
            <select
              id="ext-donation-fund"
              value={selectedFundId}
              onChange={(e) => setSelectedFundId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <option value="">
                {funds === null ? "Loading funds…" : "Select a fund (optional)"}
              </option>
              {funds?.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
              <option value="__other__" disabled hidden>
                Other
              </option>
            </select>
          </div>
          {!selectedFundId && (
            <div>
              <label htmlFor="ext-donation-fund-other" className="block text-xs font-medium text-slate-600 mb-1">
                Or type a fund name
              </label>
              <input
                id="ext-donation-fund-other"
                placeholder="e.g. Building Fund"
                value={fundName}
                onChange={(e) => setFundName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
          )}
          {studentOptions && (
            <div className="sm:col-span-2">
              <label htmlFor="ext-donation-student" className="block text-xs font-medium text-slate-600 mb-1">
                Credit to a student{studentOptions.term ? ` (${studentOptions.term})` : " — set the current term on the Students page first"}
              </label>
              <div className="flex gap-2">
                <select
                  id="ext-donation-student"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="">Not for a specific student</option>
                  {studentOptions.students.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <select
                  value={studentGivenFor}
                  onChange={(e) => setStudentGivenFor(e.target.value as "SPONSOR" | "SELF")}
                  disabled={!studentId}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  aria-label={pw("Gift type")}
                >
                  <option value="SPONSOR">Sponsor</option>
                  <option value="SELF">Self-paid</option>
                </select>
              </div>
            </div>
          )}
          <input placeholder="Campaign" value={campaign} onChange={(e) => setCampaign(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <input placeholder={pw("Giving page")} value={givingPageLabel} onChange={(e) => setGivingPageLabel(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <input placeholder={pw("Donation purpose")} value={donationPurpose} onChange={(e) => setDonationPurpose(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Personal note to the donor (optional)</label>
          <textarea placeholder="Shown on the receipt email in place of the standard thank-you line" value={donorThankYouNote} onChange={(e) => setDonorThankYouNote(e.target.value)} maxLength={2000} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" rows={3} />
        </div>
        {!isCash && (
          <textarea placeholder={pw("Internal note (never shown to the donor)")} value={internalNote} onChange={(e) => setInternalNote(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" rows={2} />
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Link to a pledge or fundraising campaign</h2>
        <p className="text-xs text-slate-500 -mt-2">
          {pw("Optional — ties this gift back into Pledges and Fundraising Campaigns reporting, so it counts toward the right totals automatically.")}
        </p>

        {donorMode === "existing" && selectedDonor && openPledges.length > 0 && (
          <div>
            <label htmlFor="ext-donation-pledge" className="block text-xs font-medium text-slate-600 mb-1">
              Fulfills a pledge
            </label>
            <select
              id="ext-donation-pledge"
              value={selectedPledgeId}
              onChange={(e) => setSelectedPledgeId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <option value="">Not tied to a pledge</option>
              {openPledges.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.campaignName} — {((p.pledgeAmountCents - p.fulfilledAmountCents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} remaining
                </option>
              ))}
            </select>
          </div>
        )}
        {donorMode === "existing" && selectedDonor && openPledges.length === 0 && (
          <p className="text-xs text-slate-400">{pw("This donor has no open pledges to link this donation to.")}</p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="ext-donation-fr-campaign" className="block text-xs font-medium text-slate-600 mb-1">
              Fundraising campaign
            </label>
            <select
              id="ext-donation-fr-campaign"
              value={selectedCampaignId}
              onChange={(e) => setSelectedCampaignId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <option value="">
                {fundraisingCampaigns === null ? "Loading campaigns…" : "Not tied to a campaign"}
              </option>
              {fundraisingCampaigns?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ext-donation-fr-team" className="block text-xs font-medium text-slate-600 mb-1">
              Team (optional)
            </label>
            <select
              id="ext-donation-fr-team"
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
              disabled={!selectedCampaignId || campaignTeams.length === 0}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
            >
              <option value="">Whole campaign</option>
              {campaignTeams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ext-donation-fr-fundraiser" className="block text-xs font-medium text-slate-600 mb-1">
              Fundraiser (optional)
            </label>
            <select
              id="ext-donation-fr-fundraiser"
              value={selectedFundraiserId}
              onChange={(e) => setSelectedFundraiserId(e.target.value)}
              disabled={!selectedCampaignId || campaignFundraisers.length === 0}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
            >
              <option value="">No specific fundraiser</option>
              {campaignFundraisers.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.displayName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <section className="space-y-4 rounded-lg bg-slate-50 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Tax deductibility</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={isTaxDeductible}
            onChange={(e) => {
              setIsTaxDeductible(e.target.checked);
              if (!e.target.checked) {
                setDeductibleAmountDiffers(false);
                setDeductibleAmount("");
              }
            }}
          />
          {pw("This donation is tax-deductible")}
        </label>
        {isTaxDeductible && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={deductibleAmountDiffers} onChange={(e) => setDeductibleAmountDiffers(e.target.checked)} />
            {pw("The deductible amount is different from the full donation amount")}
          </label>
        )}
        {isTaxDeductible && deductibleAmountDiffers && (
          <div>
            <label htmlFor="ext-donation-deductible" className="block text-xs font-medium text-slate-600 mb-1">
              Deductible amount
            </label>
            <input
              id="ext-donation-deductible"
              type="number"
              step="0.01"
              min="0"
              value={deductibleAmount}
              onChange={(e) => setDeductibleAmount(e.target.value)}
              className="w-full max-w-xs rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="0.00"
            />
          </div>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={goodsOrServicesProvided} onChange={(e) => setGoodsOrServicesProvided(e.target.checked)} />
          {pw("Goods or services were provided in exchange for this donation")}
        </label>
        {goodsOrServicesProvided && (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="ext-donation-gs-desc" className="block text-xs font-medium text-slate-600 mb-1">
                Description
              </label>
              <input
                id="ext-donation-gs-desc"
                value={goodsOrServicesDescription}
                onChange={(e) => setGoodsOrServicesDescription(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                placeholder="e.g. Banquet dinner"
              />
            </div>
            <div>
              <label htmlFor="ext-donation-gs-value" className="block text-xs font-medium text-slate-600 mb-1">
                Fair market value
              </label>
              <input
                id="ext-donation-gs-value"
                type="number"
                step="0.01"
                min="0"
                value={goodsOrServicesValue}
                onChange={(e) => setGoodsOrServicesValue(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                placeholder="0.00"
              />
            </div>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={includeInAnnualStatement} onChange={(e) => setIncludeInAnnualStatement(e.target.checked)} />
          Include in annual statement
        </label>
        <div>
          <label className="block text-sm mb-1">Send receipt to another email (optional)</label>
          <input
            type="text"
            value={receiptCc}
            onChange={(e) => setReceiptCc(e.target.value)}
            placeholder="spouse@example.com, bookkeeper@example.com"
            className="w-full max-w-md rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-700"
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={sendReceipt}
            onChange={(e) => setSendReceipt(e.target.checked)}
            disabled={!canSendReceipt}
          />
          Send receipt now {!canSendReceipt ? "(enter a donor email or another email above)" : ""}
        </label>
      </section>

      <div className="flex gap-3 pt-2">
        <button type="submit" disabled={submitting} className="rounded-lg bg-[#010409] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
          {submitting ? "Saving..." : pw("Record External Donation")}
        </button>
        <button type="button" onClick={() => router.back()} className="rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-600">
          Cancel
        </button>
      </div>
    </form>
  );
}
