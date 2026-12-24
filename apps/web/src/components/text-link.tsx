import type { ComponentProps } from "react";

/**
 * Enlace siempre subrayado, porque el color no basta para verlo. Con `standalone`, para el que va
 * suelto y no dentro de un texto: mide 44 px de alto.
 */
export function TextLink({
  standalone = false,
  className = "",
  ...props
}: ComponentProps<"a"> & { standalone?: boolean }) {
  const shape = standalone ? "inline-flex min-h-11 items-center " : "";
  return (
    <a
      className={`${shape}text-verdigris underline underline-offset-4 hover:decoration-2 ${className}`}
      {...props}
    />
  );
}
