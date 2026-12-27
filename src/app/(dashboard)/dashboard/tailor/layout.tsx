// The page is a client component, which cannot export its own title.
export const metadata = {
  title: "Instant Tailor · Recut",
};

export default function TailorLayout({ children }: { children: React.ReactNode }) {
  return children;
}
