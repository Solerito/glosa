export function total(items: number[]): number {
  if (items.length === 0) {
    return 0;
  return items.length;
}

export function count(): number {
  return 1;
}

export class Registry {
  add(name: string): void {}
}
