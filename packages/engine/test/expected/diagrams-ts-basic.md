## Dependencias

Grupos
(nada)
Cajas
  m:CartView.tsx
  m:cart.ts
  m:catalog.ts
  m:index.ts
  m:legacy.cts
Líneas
  m:CartView.tsx -> m:cart.ts
  m:catalog.ts -> m:cart.ts
  m:index.ts -> m:CartView.tsx
  m:index.ts -> m:cart.ts
  m:index.ts -> m:catalog.ts
Ocultas: 0 cajas y 0 líneas

## Clases

Grupos
(nada)
Cajas
  s:CartView.tsx#CartViewProps~0
  s:cart.ts#Cart~0
  s:cart.ts#Item~0
  s:catalog.ts#Catalog~0
  s:catalog.ts#Repository~0
  s:catalog.ts#Searchable~0
  s:catalog.ts#Status~0
  s:catalog.ts#global.Window~0
  s:CartView.tsx#CartViewProps~0 = items: readonly Item[] | onRemove: (name: string) => void
  s:cart.ts#Cart~0 = add(item: Item): void | total(): number | #items: Item[]
  s:cart.ts#Item~0 = name: string | price: number | quantity?: number
  s:catalog.ts#Catalog~0 = override key({ name }: Item): string | find(name: string): Item | null | find(name: string, filter: Filter): Item | null | find(name: string, filter?: Filter): Item | null | [Symbol.iterator](): Iterator<Item>
  s:catalog.ts#Repository~0 = static readonly limit: number | constructor( private readonly items: T[], protected label?: string, ) | get size(): number | set limit(value: number) | abstract key(item: T): string | #cache | private readonly items: T[] | protected label?: string
  s:catalog.ts#Searchable~0 = readonly size: number | get first(): T | null | find(name: string): T | null | new (items: T[]): Searchable<T>
  s:catalog.ts#Status~0 = Draft | Published = "published"
  s:catalog.ts#global.Window~0 = catalog?: Catalog
Líneas
  s:catalog.ts#Catalog~0 -> s:catalog.ts#Repository~0 extends
  s:catalog.ts#Catalog~0 -> s:catalog.ts#Searchable~0 implements
Ocultas: 0 cajas y 0 líneas

## Arquitectura

Grupos
(nada)
Cajas
  p:
  p: = Lenguajes: TypeScript | Módulos: 5
Líneas
(nada)
Ocultas: 0 cajas y 0 líneas

## Ciclos

