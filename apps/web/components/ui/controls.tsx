import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "./cn";

const buttonTones = {
  primary: "border-transparent bg-action text-on-action hover:bg-action-hover active:bg-action-active",
  secondary: "border-line bg-card text-foreground hover:border-line-hover hover:bg-card-hover",
  quiet: "border-transparent bg-transparent text-secondary hover:bg-panel hover:text-foreground",
  danger: "border-rejected-line bg-rejected-wash text-rejected hover:border-rejected",
} as const;

type ButtonTone = keyof typeof buttonTones;

export function buttonClassName(tone: ButtonTone, className?: string) {
  return cn(
    "inline-flex min-h-11 min-w-6 max-w-full items-center justify-center gap-2 rounded-lg border border-solid px-4 py-2 text-center font-interface text-sm font-semibold leading-snug",
    "motion-safe:transition-transform motion-safe:duration-150 motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60",
    buttonTones[tone],
    className,
  );
}

export function Button({ tone = "secondary", className, type = "button", ...props }: ComponentPropsWithRef<"button"> & { tone?: ButtonTone }) {
  return <button {...props} type={type} className={buttonClassName(tone, className)} />;
}

export function Field({ label, children, className, ...props }: ComponentPropsWithRef<"label"> & { label: ReactNode }) {
  return <label {...props} className={cn("grid min-w-0 content-start gap-1.5 text-sm font-semibold text-secondary", className)}>
    {label}{children}
  </label>;
}

const fieldControl = "min-h-11 w-full min-w-0 rounded-lg border border-solid border-line bg-input px-3 py-2 font-interface text-sm text-foreground placeholder:font-interface placeholder:font-normal placeholder:text-muted hover:border-line-hover focus:border-focus disabled:cursor-not-allowed disabled:opacity-60";

export function Input({ className, ...props }: ComponentPropsWithRef<"input">) {
  return <input {...props} className={cn(fieldControl, className)} />;
}

export function Select({ className, ...props }: ComponentPropsWithRef<"select">) {
  return <select {...props} className={cn(fieldControl, className)} />;
}

export function Textarea({ className, ...props }: ComponentPropsWithRef<"textarea">) {
  return <textarea {...props} className={cn(fieldControl, "min-h-24 resize-y", className)} />;
}
