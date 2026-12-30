import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

export type ButtonVariant = "primary" | "outline" | "quiet" | "danger";
export type ButtonSize = "default" | "compact";

const variantClass: Record<ButtonVariant, string> = {
  primary: "button-primary",
  outline: "button-outline",
  quiet: "button-quiet",
  danger: "ui-confirm-danger",
};

const sizeClass: Record<ButtonSize, string> = {
  default: "",
  compact: "ui-button-compact",
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
};

/** Canonical button primitive: visual variants are CSS-token driven; business behavior remains caller-owned. */
export function Button({
  variant = "primary",
  size = "default",
  className = "",
  type = "button",
  children,
  ref,
  ...props
}: ButtonProps) {
  const classes = ["button", variantClass[variant], sizeClass[size], className].filter(Boolean).join(" ");
  return <button {...props} ref={ref} type={type} className={classes}>{children}</button>;
}

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

/** Reusable semantic status label for new and migrated screens. */
export function StatusBadge({ tone = "neutral", children, className = "" }: {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}) {
  return <span className={["ui-status-badge", `is-${tone}`, className].filter(Boolean).join(" ")}>{children}</span>;
}

/** Semantic surface wrapper for shared panels and grouped content. */
export function Surface({ as: Element = "section", tone = "default", className = "", children }: {
  as?: "section" | "article" | "div";
  tone?: "default" | "muted" | "raised";
  className?: string;
  children: ReactNode;
}) {
  return <Element className={["ui-surface", `is-${tone}`, className].filter(Boolean).join(" ")}>{children}</Element>;
}
