import type { ReactNode } from "react";
import { Spinner } from "./icons/Spinner";

export function Button({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <button type="button">{busy ? <Spinner /> : children}</button>;
}
