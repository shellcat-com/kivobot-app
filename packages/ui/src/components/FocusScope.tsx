import { FocusScope as RadixFocusScope } from "radix-ui/internal";
import type { ComponentProps } from "react";

/**
 * Keeps keyboard focus inside a region, for a modal surface that is not a Dialog, such as the
 * details panel's bottom sheet. `trapped` stops focus leaving; `loop` makes Tab go from the
 * last control to the first and back. Radix's own layers (menus, selects, popovers) opened
 * from inside stack on top of it and work as usual.
 */
export const FocusScope = RadixFocusScope.Root;
export type FocusScopeProps = ComponentProps<typeof RadixFocusScope.Root>;
