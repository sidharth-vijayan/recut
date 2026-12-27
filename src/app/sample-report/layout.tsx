// The page is a client component, which cannot export its own title.
export const metadata = {
  title: "Sample report · Recut",
};

export default function SampleReportLayout({ children }: { children: React.ReactNode }) {
  return children;
}
