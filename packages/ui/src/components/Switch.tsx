import { Slider as R, Switch as S } from "radix-ui";
import type { Ref } from "react";
import { cn } from "../cn.ts";

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

/** On or off. Space toggles it. The track grows its hit area to 32 px. */
export function Switch({ className, ref, ...rest }: SwitchProps) {
  return (
    <S.Root
      ref={ref}
      className={cn(
        "group relative inline-flex h-5.5 w-9.5 shrink-0 items-center rounded-full border border-border-control bg-(--field) after:absolute after:-inset-1.5 after:content-[''] data-disabled:cursor-not-allowed data-disabled:opacity-50 data-[state=checked]:border-accent data-[state=checked]:bg-accent",
        className,
      )}
      {...rest}
    >
      <S.Thumb className="block size-4 translate-x-0.5 rounded-full bg-muted shadow-[0_1px_2px_var(--shadow-color)] transition-[translate] duration-(--duration-press) ease-standard data-[state=checked]:translate-x-4.5 data-[state=checked]:bg-ink-on-fill" />
    </S.Root>
  );
}

export interface SliderProps {
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-valuetext"?: string;
  className?: string;
}

/** One value on a range. Arrow keys step, Home and End jump to the ends. */
export function Slider({
  value,
  defaultValue,
  onValueChange,
  min = 0,
  max = 100,
  step = 1,
  disabled,
  className,
  ...aria
}: SliderProps) {
  return (
    <R.Root
      value={value === undefined ? undefined : [value]}
      defaultValue={defaultValue === undefined ? undefined : [defaultValue]}
      onValueChange={(v) => {
        if (v[0] !== undefined) onValueChange?.(v[0]);
      }}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      className={cn(
        "relative flex h-8 w-44 touch-none select-none items-center data-disabled:opacity-50",
        className,
      )}
    >
      <R.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-border-control">
        <R.Range className="absolute h-full rounded-full bg-accent" />
      </R.Track>
      <R.Thumb
        aria-label={aria["aria-label"]}
        aria-valuetext={aria["aria-valuetext"]}
        className="block size-4.5 rounded-full border-[5px] border-accent bg-ink-on-fill shadow-[0_1px_3px_var(--shadow-color)]"
      />
    </R.Root>
  );
}
