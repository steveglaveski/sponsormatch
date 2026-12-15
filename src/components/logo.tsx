import Link from "next/link";
import { cn } from "@/lib/utils";

export function Logo({
  href = "/",
  tone = "default",
  className,
}: {
  href?: string;
  tone?: "default" | "light";
  className?: string;
}) {
  const light = tone === "light";

  return (
    <Link href={href} className={cn("inline-flex items-center gap-2.5", className)}>
      <span
        className={cn(
          "flex size-8 items-center justify-center rounded-lg",
          light ? "bg-white/15 text-white" : "bg-primary text-primary-foreground"
        )}
        aria-hidden
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 15.5c2.2-5.2 4.6-8 8-8s5.8 2.8 8 8" strokeLinecap="round" />
          <path d="M7.5 15.5h9" strokeLinecap="round" />
          <circle cx="12" cy="15.5" r="1.15" fill="currentColor" stroke="none" />
        </svg>
      </span>
      <span
        className={cn(
          "font-display text-lg leading-none font-semibold tracking-tight",
          light ? "text-white" : "text-foreground"
        )}
      >
        SponsorMatch
      </span>
    </Link>
  );
}
