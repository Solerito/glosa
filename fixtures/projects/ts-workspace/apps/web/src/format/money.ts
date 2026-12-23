const formatter = new Intl.NumberFormat("es", { style: "currency", currency: "EUR" });

export function money(value: number): string {
  return formatter.format(value);
}
