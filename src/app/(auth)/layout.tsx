import { Logo } from "@/components/logo";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-primary p-12 text-primary-foreground lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-30"
          aria-hidden
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 20%, white 0, transparent 42%), radial-gradient(circle at 80% 0%, white 0, transparent 28%)",
          }}
        />
        <Logo href="/" tone="light" className="relative" />
        <div className="relative max-w-md">
          <p className="font-display text-4xl leading-[1.15] font-semibold">
            Find the businesses already backing clubs near you.
          </p>
          <p className="mt-4 text-base leading-relaxed text-primary-foreground/80">
            Search local sports clubs, see who sponsors them, and send a personalised note the same day.
          </p>
        </div>
        <p className="relative text-sm text-primary-foreground/70">
          For grassroots clubs in Australia and the United States.
        </p>
      </aside>
      <div className="flex items-center justify-center bg-background px-4 py-12">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
