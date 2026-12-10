import type { HTMLAttributes } from "react";

export function Card({
  className = "",
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  // Default card padding: 16px on phones, 20px from sm up. A caller that
  // sets its own padding (e.g. p-0 around a table) keeps it at every size.
  const padding = /(^|\s)p-/.test(className) ? "" : "p-4 sm:p-5";
  return (
    <div
      className={`rounded-2xl bg-surface ${padding} shadow-sm ring-1 ring-border ${className}`}
      {...props}
    />
  );
}
