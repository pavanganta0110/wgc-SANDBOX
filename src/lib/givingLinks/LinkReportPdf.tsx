import { Document, Page, Text, View, Image, StyleSheet } from "@react-pdf/renderer";
import type { OrganizationBranding } from "@/lib/exports/organizationBranding";
import { formatCents } from "@/lib/format";
import { linkReportTotals, shortDate, type LinkReportRow } from "./linkReport";

const styles = StyleSheet.create({
  page: { padding: 32, paddingBottom: 56, fontSize: 9, fontFamily: "Helvetica", color: "#0f172a" },
  org: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  logo: { width: 40, height: 40, objectFit: "contain", marginRight: 10 },
  orgName: { fontSize: 14, fontWeight: 700 },
  muted: { color: "#64748b", marginTop: 2 },
  title: { fontSize: 12, fontWeight: 700, marginTop: 6 },
  row: { flexDirection: "row", borderBottom: 1, borderBottomColor: "#e2e8f0" },
  head: { flexDirection: "row", backgroundColor: "#f1f5f9", fontWeight: 700, marginTop: 10 },
  name: { width: "30%", padding: 5 },
  status: { width: "11%", padding: 5 },
  gifts: { width: "7%", padding: 5, textAlign: "right" },
  money: { width: "13%", padding: 5, textAlign: "right" },
  donor: { width: "50%", padding: 5 },
  donorGifts: { width: "10%", padding: 5, textAlign: "right" },
  donorMoney: { width: "20%", padding: 5, textAlign: "right" },
  note: { color: "#64748b", marginTop: 8 },
  footer: { position: "absolute", bottom: 20, left: 32, right: 32, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: "#94a3b8" },
});

// react-pdf only wraps at spaces, so break a very long word before it runs into the next column.
const wrappable = (text: string) => text.replace(/\S{32}(?=\S)/g, "$& ");

type Figures = ReturnType<typeof linkReportTotals>;

function Row({ name, subtitle, status, figures, style }: { name: string; subtitle?: string; status: string; figures: Figures; style: typeof styles.row | typeof styles.head }) {
  return (
    <View style={style} wrap={false}>
      <View style={styles.name}>
        <Text>{wrappable(name)}</Text>
        {subtitle && <Text style={styles.muted}>{wrappable(subtitle)}</Text>}
      </View>
      <Text style={styles.status}>{status}</Text>
      <Text style={styles.gifts}>{figures.gifts}</Text>
      <Text style={styles.money}>{formatCents(figures.collectedCents)}</Text>
      <Text style={styles.money}>{formatCents(figures.refundedCents)}</Text>
      <Text style={styles.money}>{formatCents(figures.returnedCents)}</Text>
      <Text style={styles.money}>{formatCents(figures.netCents)}</Text>
    </View>
  );
}

/** One link's page: its totals, then who gave through it. */
function LinkDonors({ link, timeZone }: { link: LinkReportRow; timeZone: string }) {
  const gifts = link.donors.reduce((n, d) => n + d.gifts, 0);
  const cents = link.donors.reduce((n, d) => n + d.cents, 0);
  return (
    <>
      <Text style={styles.title}>{wrappable(link.name)}</Text>
      <Text style={styles.muted}>
        Collected {formatCents(link.collectedCents)}, refunded {formatCents(link.refundedCents)}, returned {formatCents(link.returnedCents)}, net {formatCents(link.netCents)}.
      </Text>
      <View style={styles.head} fixed>
        <Text style={styles.donor}>Donor</Text>
        <Text style={styles.donorGifts}>Gifts</Text>
        <Text style={styles.donorMoney}>Amount</Text>
        <Text style={styles.donorMoney}>Last gift</Text>
      </View>
      {link.donors.map((d, i) => (
        <View key={i} style={styles.row} wrap={false}>
          <View style={styles.donor}>
            <Text>{wrappable(d.name)}</Text>
            {d.email !== "" && <Text style={styles.muted}>{wrappable(d.email)}</Text>}
          </View>
          <Text style={styles.donorGifts}>{d.gifts}</Text>
          <Text style={styles.donorMoney}>{formatCents(d.cents)}</Text>
          <Text style={styles.donorMoney}>{shortDate(d.lastGiftAt, timeZone)}</Text>
        </View>
      ))}
      {link.donors.length === 0 ? (
        <Text style={styles.note}>No successful gifts to list.</Text>
      ) : (
        <View style={styles.head} wrap={false}>
          <Text style={styles.donor}>
            Total ({link.donors.length} {link.donors.length === 1 ? "donor" : "donors"})
          </Text>
          <Text style={styles.donorGifts}>{gifts}</Text>
          <Text style={styles.donorMoney}>{formatCents(cents)}</Text>
          <Text style={styles.donorMoney} />
        </View>
      )}
      <Text style={styles.note}>The donor list shows successful payments before refunds and returns, so it can differ from the collected total above.</Text>
    </>
  );
}

function Sheet({ branding, subtitle, children }: { branding: OrganizationBranding | null; subtitle: string; children: React.ReactNode }) {
  return (
    <Page size="LETTER" orientation="landscape" style={styles.page}>
      <View style={styles.org}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- @react-pdf Image has no alt; this is a PDF, not HTML */}
        {branding?.logo && <Image src={branding.logo} style={styles.logo} />}
        <View>
          <Text style={styles.orgName}>{branding?.name ?? "Organization"}</Text>
          {branding?.address && <Text style={styles.muted}>{branding.address}</Text>}
        </View>
      </View>
      <Text style={styles.muted}>{subtitle}</Text>
      {children}
      <View style={styles.footer} fixed>
        <Text>Powered by WGC Payments</Text>
        <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
      </View>
    </Page>
  );
}

/** With several links: a summary page, then each link's donors on its own page. With one: just that link. */
export default function LinkReportPdf({ rows, branding, generatedAt, timeZone, periodLabel }: { rows: LinkReportRow[]; branding: OrganizationBranding | null; generatedAt: string; timeZone: string; periodLabel: string }) {
  const subtitle = `${periodLabel}. Generated ${generatedAt}.`;
  return (
    <Document>
      {rows.length > 1 && (
        <Sheet branding={branding} subtitle={`${subtitle} Gifts made without a giving link are not included.`}>
          <Text style={styles.title}>Collected by giving link</Text>
          <View style={styles.head} fixed>
            <Text style={styles.name}>Giving link</Text>
            <Text style={styles.status}>Status</Text>
            <Text style={styles.gifts}>Gifts</Text>
            <Text style={styles.money}>Collected</Text>
            <Text style={styles.money}>Refunded</Text>
            <Text style={styles.money}>Returned</Text>
            <Text style={styles.money}>Net</Text>
          </View>
          {rows.map((r, i) => (
            <Row key={i} name={r.name} subtitle={r.title === r.name ? undefined : r.title} status={r.status.charAt(0) + r.status.slice(1).toLowerCase()} figures={r} style={styles.row} />
          ))}
          <Row name={`Total (${rows.length} links)`} status="" figures={linkReportTotals(rows)} style={styles.head} />
        </Sheet>
      )}
      {rows.map((r, i) => (
        <Sheet key={i} branding={branding} subtitle={subtitle}>
          <LinkDonors link={r} timeZone={timeZone} />
        </Sheet>
      ))}
    </Document>
  );
}
