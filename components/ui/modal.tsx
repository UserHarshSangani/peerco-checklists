"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

const DEFAULT_PANEL_CLASSNAME =
  "max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-surface p-6 shadow-xl outline-none";

const DRAWER_PANEL_CLASSNAME =
  "safe-bottom max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-surface p-6 shadow-xl outline-none";

export function Modal({
  title,
  onClose,
  children,
  closeOnOverlayClick = true,
  panelClassName,
  variant = "center",
}: {
  title?: string;
  onClose: () => void;
  children: ReactNode;
  closeOnOverlayClick?: boolean;
  panelClassName?: string;
  /** "bottom" renders as a full-width bottom sheet (a Drawer) instead of a centred dialog. */
  variant?: "center" | "bottom";
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    panelRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const resolvedPanelClassName =
    panelClassName ??
    (variant === "bottom" ? DRAWER_PANEL_CLASSNAME : DEFAULT_PANEL_CLASSNAME);

  const dialog = (
    <div
      className={`fixed inset-0 z-50 flex bg-black/50 ${
        variant === "bottom"
          ? "items-end justify-center"
          : "items-center justify-center p-4"
      }`}
      onClick={closeOnOverlayClick ? onClose : undefined}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className={resolvedPanelClassName}
      >
        {title && (
          <h3
            id={titleId}
            className="mb-4 text-lg font-semibold text-text"
          >
            {title}
          </h3>
        )}
        {children}
      </div>
    </div>
  );

  // Portalled to <body> so a dialog opened from inside a frosted-glass card
  // (backdrop-filter makes that card the box `position: fixed` resolves
  // against) still covers the whole screen.
  if (typeof document === "undefined") return dialog;
  return createPortal(dialog, document.body);
}

// A bottom sheet — same dialog behaviour as Modal (focus trap, Escape,
// overlay click), just anchored to the bottom edge full-width. Handy on
// mobile where a centred dialog feels out of place.
export function Drawer(props: Omit<Parameters<typeof Modal>[0], "variant">) {
  return <Modal {...props} variant="bottom" />;
}
