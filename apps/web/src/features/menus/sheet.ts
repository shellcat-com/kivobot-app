// A dialog drawn as a bottom sheet below 840 px (DESIGN.md: a sheet is a dialog's form on a
// phone). It overrides the Dialog's centred placement, and makes every control and menu row
// 44 px tall (11 spacing units), large ones 48 px, as master plan 8.11 asks for touch screens. Tailwind reads
// these class names from this file as written, so each stays one literal string.

export const SHEET_CLASS =
  "top-auto! bottom-0! left-0! translate-x-0! translate-y-0! w-full! max-w-none! max-h-(--sheet-max-height)! rounded-b-none! rounded-t-sheet! p-4! pb-[max(var(--space-4),env(safe-area-inset-bottom))]! [--control-height:calc(var(--space-unit)*11)] [--menu-row-height:calc(var(--space-unit)*11)] [--control-height-lg:calc(var(--space-unit)*12)]";

// The sheet's footer stays at the bottom edge while the content above it scrolls, so the
// primary action is always on screen. It goes on the last element inside the sheet's content.
// The negative margins cover the sheet's own padding, and the padding puts it back inside.

export const SHEET_FOOTER_CLASS =
  "sticky bottom-0 z-10 -mx-4 -mb-[max(var(--space-4),env(safe-area-inset-bottom))] bg-surface-1 px-4 pt-3 pb-[max(var(--space-4),env(safe-area-inset-bottom))]";
