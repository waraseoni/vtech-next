// Print statement filters URL search params se aate hain (useSearchParams),
// isliye route dynamic rehna chahiye — static prerender par Suspense error na aaye.
export const dynamic = "force-dynamic";

export default function SupplierLedgerPrintLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
