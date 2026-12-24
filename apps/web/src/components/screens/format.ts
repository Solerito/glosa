const number = new Intl.NumberFormat("es", { useGrouping: "always", maximumFractionDigits: 1 });

export const formatNumber = (value: number) => number.format(value);

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${number.format(bytes)} bytes`;
  if (bytes < 1_000_000) return `${number.format(bytes / 1000)} kB`;
  return `${number.format(bytes / 1_000_000)} MB`;
}
