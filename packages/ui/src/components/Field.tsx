import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from "react";
import { cn } from "../cn.ts";

export const fieldClass =
  "w-full rounded-control border border-border-control bg-(--field) px-3 text-fg placeholder:text-faint disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
}

export function Input({ invalid, className, ref, ...rest }: InputProps) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(fieldClass, "h-(--control-height) font-ui text-body", className)}
      {...rest}
    />
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  /** Use the prompt font and size, for the message box. */
  prompt?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ invalid, prompt, className, rows = 3, ref, ...rest }: TextareaProps) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cn(
        fieldClass,
        "resize-y py-2",
        prompt ? "font-prompt text-prompt" : "font-ui text-body",
        className,
      )}
      {...rest}
    />
  );
}
