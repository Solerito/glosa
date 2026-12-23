import { randomUUID } from "node:crypto";

export abstract class Entity {
  static create<T extends Entity>(this: new (id: string) => T): T {
    return new this(randomUUID());
  }

  constructor(readonly id: string) {}

  equals(other: Entity): boolean {
    return other.id === this.id && this.kind() === other.kind();
  }

  protected abstract kind(): string;
}

export const sameEntity = (a: Entity, b: Entity) => a.equals(b);
