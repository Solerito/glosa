// Los archivos de código que no se han podido leer (R5 de la 3.5): con ellos, no encontrar algo no
// quiere decir que no esté.
import type { ProjectModel } from "../model/project";

export function unreadSources({ files }: ProjectModel): { count: number; isAll: boolean } {
  let count = 0;
  let isRead = false;
  for (const { role, status } of files) {
    if (role !== "source") continue;
    if (status.kind === "failed") count += 1;
    else if (status.kind === "analyzed" || status.kind === "partial") isRead = true;
  }
  return { count, isAll: count > 0 && !isRead };
}
