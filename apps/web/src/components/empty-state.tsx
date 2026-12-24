import type { ReactNode } from "react";

/** Qué falta y, si se puede hacer algo, con qué. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="space-y-3">
      <p className="text-faded">{children}</p>
      {action}
    </div>
  );
}
