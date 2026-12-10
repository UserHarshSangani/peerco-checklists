import Link from "next/link";

// A teal "P" app tile, then "PeerCo" in the bold display face with
// "Daybook" beneath it at a smaller size — the one place the two words of the product
// name are hardcoded together as a lockup, matching how a wordmark works
// everywhere else in the brand (see lib/brand.ts for the plain-text name).
export function Wordmark({
  tone = "on-light",
  href,
}: {
  tone?: "on-light" | "on-dark";
  href?: string;
}) {
  const textClass = tone === "on-dark" ? "text-sidebar-fg" : "text-text";
  const subClass = tone === "on-dark" ? "text-sidebar-fg/70" : "text-muted";

  const content = (
    <span className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#2a9b84] to-[#0f5d50] text-lg font-extrabold text-white shadow-[0_6px_14px_-6px_rgb(15_93_80/0.7),inset_0_1px_0_rgb(255_255_255/0.3)]"
      >
        P
      </span>
      <span className="font-serif leading-none">
        <span className={`block text-lg font-bold tracking-tight ${textClass}`}>PeerCo</span>
        <span className={`block text-sm font-medium ${subClass}`}>Daybook</span>
      </span>
    </span>
  );

  if (href) {
    return (
      <Link href={href} className="inline-block">
        {content}
      </Link>
    );
  }
  return content;
}
