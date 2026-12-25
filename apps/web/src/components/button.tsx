import type { ComponentProps } from "react";

const base =
  "inline-flex min-h-11 items-center justify-center rounded border px-[1.125rem] font-serif disabled:cursor-not-allowed disabled:border-dashed disabled:border-faded disabled:bg-transparent disabled:text-faded";

const variants = {
  primary: `${base} border-ink bg-ink text-paper enabled:hover:border-faded enabled:hover:bg-faded`,
  secondary: `${base} border-ink bg-transparent text-ink enabled:hover:bg-tint`,
  /** Para las que se repiten en cada bloque. Con `aria-disabled` pierde el subrayado. */
  quiet:
    "inline-flex min-h-11 min-w-11 items-center justify-center rounded px-2 font-serif text-sm text-verdigris underline underline-offset-4 hover:bg-tint aria-disabled:cursor-not-allowed aria-disabled:text-faded aria-disabled:no-underline aria-disabled:hover:bg-transparent",
} as const;

export function Button({
  variant = "secondary",
  type = "button",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof variants }) {
  const classes = className ? `${variants[variant]} ${className}` : variants[variant];
  return <button type={type} className={classes} {...props} />;
}
