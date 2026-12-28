// Lo que falta del análisis (R5 de la 3.5): con archivos de código sin leer, o cortado por tiempo,
// no encontrar algo no quiere decir que no esté.
import type { ProjectModel, SkipReason } from "../model/project";

/** Los saltados que tenían código dentro. */
const UNREAD: ReadonlySet<SkipReason> = new Set(["binary", "limit", "too-large"]);

export function unreadSources({ files }: ProjectModel): { count: number; isAll: boolean } {
  let count = 0;
  let isRead = false;
  for (const { role, status } of files) {
    if (role !== "source") continue;
    if (status.kind === "failed" || (status.kind === "skipped" && UNREAD.has(status.reason))) {
      count += 1;
    } else if (status.kind === "analyzed" || status.kind === "partial") isRead = true;
  }
  return { count, isAll: count > 0 && !isRead };
}

export const isCutByTime = ({ diagnostics }: ProjectModel): boolean =>
  diagnostics.some(({ code, params }) => code === "limit-reached" && params.limit === "total-time");
