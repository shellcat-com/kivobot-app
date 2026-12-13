// @kivobot/ui: design tokens, themes, primitives, and the avatar system.
// Styles: import "@kivobot/ui/styles.css" once from the app's Tailwind entry.

export type { BotAvatarProps } from "./avatar/BotAvatar.tsx";
export { BotAvatar, SMALL_DRAWING_MAX } from "./avatar/BotAvatar.tsx";
export type { Facet, Flap, Fold, FoldDrawing } from "./avatar/folds.ts";
export { FOLDS } from "./avatar/folds.ts";
export type { BadgeKind, Posture } from "./avatar/posture.ts";
export { postureFor } from "./avatar/posture.ts";
export type { AvatarColor, AvatarShape, AvatarSize, BotState } from "./avatar/types.ts";
export {
  AVATAR_COLOR_NAMES,
  AVATAR_COLORS,
  AVATAR_SHAPE_NAMES,
  AVATAR_SHAPES,
  AVATAR_SIZES,
  BOT_STATE_WORDS,
  BOT_STATES,
} from "./avatar/types.ts";
export { cn } from "./cn.ts";
export type {
  ButtonProps,
  ButtonSize,
  ButtonVariant,
  IconButtonProps,
} from "./components/Button.tsx";
export { Button, buttonClass, IconButton, Spinner } from "./components/Button.tsx";
export type {
  AvatarProps,
  BadgeProps,
  CardProps,
  KbdProps,
  Platform,
  ScrollAreaProps,
  StatusDotProps,
  StatusTone,
} from "./components/Display.tsx";
export {
  Avatar,
  Badge,
  Card,
  detectPlatform,
  formatShortcut,
  Kbd,
  ScrollArea,
  Skeleton,
  StatusDot,
} from "./components/Display.tsx";
export type { InputProps, TextareaProps } from "./components/Field.tsx";
export { Input, Textarea } from "./components/Field.tsx";
export type { FocusScopeProps } from "./components/FocusScope.tsx";
export { FocusScope } from "./components/FocusScope.tsx";
export { ContextMenu, Menu, MenuShortcut } from "./components/Menu.tsx";
export type { DialogProps, PopoverProps } from "./components/Overlay.tsx";
export { Dialog, DialogClose, Popover, PopoverClose } from "./components/Overlay.tsx";
export type { SelectOption, SelectProps } from "./components/Select.tsx";
export { Select } from "./components/Select.tsx";
export type { SliderProps, SwitchProps } from "./components/Switch.tsx";
export { Slider, Switch } from "./components/Switch.tsx";
export { Tabs } from "./components/Tabs.tsx";
export type { ToastProps } from "./components/Toast.tsx";
export {
  keepNoticesAbove,
  noticeAreaClass,
  TOAST_DURATION_MS,
  Toast,
  ToastProvider,
} from "./components/Toast.tsx";
export type { TooltipProps } from "./components/Tooltip.tsx";
export { Tooltip } from "./components/Tooltip.tsx";
export * from "./themes/index.ts";
