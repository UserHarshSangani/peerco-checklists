"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Volume2, VolumeX } from "lucide-react";
import {
  playClick,
  readClickSoundEnabled,
  setClickSoundEnabled,
  subscribeClickSound,
} from "@/lib/click-sound";

const CLICKABLE =
  'button, a[href], [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="option"], summary, label, input[type="checkbox"], input[type="radio"], input[type="submit"], input[type="button"], select';

// Typing into a field is not a "tap" — even when the field sits inside a
// clickable <label>.
function isTextEntry(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  if (el instanceof HTMLInputElement) {
    return !["checkbox", "radio", "button", "submit", "reset", "file", "range", "color"].includes(
      el.type,
    );
  }
  return false;
}

function useClickSoundEnabled() {
  return useSyncExternalStore(subscribeClickSound, readClickSoundEnabled, () => true);
}

// Mounted once in the root layout: plays the tap sound for any interactive
// element, so no individual button needs to know about it.
export function ClickSound() {
  const enabled = useClickSoundEnabled();

  useEffect(() => {
    if (!enabled) return;
    function onPointerDown(event: PointerEvent) {
      if (event.button !== 0) return;
      if (isTextEntry(event.target as Element | null)) return;
      const target = (event.target as Element | null)?.closest?.(CLICKABLE);
      if (!target) return;
      if (target.matches(":disabled, [aria-disabled='true']")) return;
      playClick();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (isTextEntry(event.target as Element | null)) return;
      const target = (event.target as Element | null)?.closest?.(CLICKABLE);
      if (!target || target.matches(":disabled, select")) return;
      playClick();
    }
    document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, { capture: true });
      document.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [enabled]);

  return null;
}

export function ClickSoundToggle() {
  const enabled = useClickSoundEnabled();
  const label = enabled ? "Tap sound on" : "Tap sound off";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={label}
      title={label}
      onClick={() => setClickSoundEnabled(!enabled)}
      className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-full bg-border/50 px-2.5 text-muted transition hover:text-text"
    >
      {enabled ? (
        <Volume2 className="h-4 w-4" aria-hidden="true" />
      ) : (
        <VolumeX className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
}
