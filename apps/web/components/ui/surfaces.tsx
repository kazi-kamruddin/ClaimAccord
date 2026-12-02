import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "./cn";

export function BentoCard({ as: Tag = "article", className, ...props }: ComponentPropsWithRef<"article"> & { as?: "article" | "section" }) {
  return <Tag {...props} className={cn("min-w-0 rounded-[14px] border border-solid border-line bg-card p-4 sm:p-6", className)} />;
}

export function SectionHeader({ children, className, ...props }: ComponentPropsWithRef<"header">) {
  return <header {...props} className={cn("flex min-w-0 flex-wrap items-baseline justify-between gap-x-5 gap-y-2", className)}>{children}</header>;
}

const calloutTones = {
  info: "border-oracle-line bg-oracle-wash text-oracle",
  warning: "border-pending-line bg-pending-wash text-pending",
  error: "border-rejected-line bg-rejected-wash text-rejected",
  pending: "border-pending-line bg-pending-wash text-pending",
} as const;

export function Callout({ tone = "info", className, ...props }: ComponentPropsWithRef<"div"> & { tone?: keyof typeof calloutTones }) {
  return <div {...props} className={cn("min-w-0 rounded-lg border border-solid px-4 py-3 text-sm leading-relaxed wrap-anywhere", calloutTones[tone], className)} />;
}

export function EmptyState({ className, ...props }: ComponentPropsWithRef<"p">) {
  return <p {...props} className={cn("my-0 rounded-lg border border-dashed border-line bg-panel p-4 text-sm leading-relaxed text-secondary", className)} />;
}

export function Skeleton({ className, ...props }: ComponentPropsWithRef<"span">) {
  return <span {...props} aria-hidden="true" className={cn("block h-3 rounded-sm bg-card-hover motion-safe:animate-pulse", className)} />;
}

export function KeyValue({ className, ...props }: ComponentPropsWithRef<"dl">) {
  return <dl {...props} className={cn("m-0 grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2", className)} />;
}

export function KeyValueRow({ term, children }: { term: ReactNode; children: ReactNode }) {
  return <><dt className="text-secondary">{term}</dt><dd className="m-0 min-w-0 wrap-anywhere">{children}</dd></>;
}

export function MonoHash({ value, className, ...props }: Omit<ComponentPropsWithRef<"code">, "children" | "title"> & { value: string }) {
  return <code {...props} title={value} className={cn("inline-block max-w-full truncate align-bottom font-technical text-xs tabular-nums", className)}>{value}</code>;
}

export function TelemetryDot({ pulse = false, className }: { pulse?: boolean; className?: string }) {
  return <span aria-hidden="true" className={cn(pulse ? "status-dot-pulse" : "inline-block size-2 shrink-0 rounded-full bg-current", className)} />;
}

export function BadgeFrame({ className, ...props }: ComponentPropsWithRef<"span">) {
  return <span {...props} className={cn("max-w-full min-w-0 items-center wrap-anywhere font-interface font-semibold tabular-nums", className)} />;
}

export function Table({ className, ...props }: ComponentPropsWithRef<"table">) {
  return <table {...props} className={cn("w-full border-collapse text-left text-sm", className)} />;
}
