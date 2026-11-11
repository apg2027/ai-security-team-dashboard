"use client";
import { useEffect, useRef } from "react";

/**
 * Accessibility helpers shared by modal dialogs:
 *  - Escape key closes the modal
 *  - Background scroll is locked while open
 *  - Focus moves into the dialog on open and returns to the trigger on close
 *
 * Pair with `role="dialog"` and `aria-modal="true"` on the dialog element,
 * and spread the returned ref onto that element.
 */
export function useModalA11y(onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    // Lock background scroll
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // Move focus into the dialog (first focusable element, else the dialog itself)
    const dialog = dialogRef.current;
    const firstFocusable = dialog?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    (firstFocusable ?? dialog)?.focus();

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = originalOverflow;
      // Restore focus to whatever opened the modal
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  return dialogRef;
}
