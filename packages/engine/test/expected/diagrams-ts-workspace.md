## Dependencias

Grupos
  g:apps/web/src
  g:apps/web/src/format
  g:apps/web/src/orders
  g:packages
  g:packages/core/src
  g:packages/ui/src
  g:packages/ui/src/icons
Cajas
  m:apps/web/src/format/index.ts en g:apps/web/src/format
  m:apps/web/src/format/money.ts en g:apps/web/src/format
  m:apps/web/src/main.tsx en g:apps/web/src
  m:apps/web/src/orders/customer.ts en g:apps/web/src/orders
  m:apps/web/src/orders/order-repository.ts en g:apps/web/src/orders
  m:apps/web/src/orders/order.ts en g:apps/web/src/orders
  m:packages/core/src/entity.ts en g:packages/core/src
  m:packages/core/src/index.ts en g:packages/core/src
  m:packages/core/src/repository.ts en g:packages/core/src
  m:packages/ui/src/Button.tsx en g:packages/ui/src
  m:packages/ui/src/icons/Spinner.tsx en g:packages/ui/src/icons
  m:packages/ui/src/index.ts en g:packages/ui/src
  x:crypto
  x:react
Líneas
  m:apps/web/src/format/index.ts -> m:apps/web/src/format/money.ts
  m:apps/web/src/main.tsx -> m:apps/web/src/format/index.ts
  m:apps/web/src/main.tsx -> m:apps/web/src/orders/order-repository.ts
  m:apps/web/src/main.tsx -> m:apps/web/src/orders/order.ts
  m:apps/web/src/main.tsx -> m:packages/ui/src/icons/Spinner.tsx
  m:apps/web/src/main.tsx -> m:packages/ui/src/index.ts
  m:apps/web/src/orders/customer.ts -> m:apps/web/src/orders/order.ts ciclo
  m:apps/web/src/orders/order-repository.ts -> m:apps/web/src/orders/order.ts
  m:apps/web/src/orders/order-repository.ts -> m:packages/core/src/index.ts
  m:apps/web/src/orders/order.ts -> m:apps/web/src/orders/customer.ts ciclo
  m:apps/web/src/orders/order.ts -> m:packages/core/src/index.ts
  m:packages/core/src/entity.ts -> x:crypto
  m:packages/core/src/index.ts -> m:packages/core/src/entity.ts
  m:packages/core/src/index.ts -> m:packages/core/src/repository.ts
  m:packages/core/src/repository.ts -> m:packages/core/src/entity.ts
  m:packages/ui/src/Button.tsx -> m:packages/ui/src/icons/Spinner.tsx
  m:packages/ui/src/Button.tsx -> x:react
  m:packages/ui/src/index.ts -> m:packages/ui/src/Button.tsx
Ocultas: 0 cajas y 0 líneas

## Clases

Grupos
  g:apps/web/src/orders
  g:packages/core/src
Cajas
  s:apps/web/src/orders/customer.ts#Customer~0 en g:apps/web/src/orders
  s:apps/web/src/orders/order-repository.ts#OrderRepository~0 en g:apps/web/src/orders
  s:apps/web/src/orders/order.ts#Order~0 en g:apps/web/src/orders
  s:packages/core/src/entity.ts#Entity~0 en g:packages/core/src
  s:packages/core/src/repository.ts#MemoryRepository~0 en g:packages/core/src
  s:packages/core/src/repository.ts#NotFoundError~0 en g:packages/core/src
  s:packages/core/src/repository.ts#Reader~0 en g:packages/core/src
  s:apps/web/src/orders/customer.ts#Customer~0 = constructor( readonly name: string, readonly first: Order, ) | readonly name: string | readonly first: Order | discount(total: number): number | isRegular(): boolean
  s:apps/web/src/orders/order-repository.ts#OrderRepository~0 = override store(order: Order): void | protected override validate(order: Order): void | private log(order: Order): void
  s:apps/web/src/orders/order.ts#Order~0 = customer: Customer | null | prices: number[] | total(): number | assign(name: string): void | protected override kind()
  s:packages/core/src/entity.ts#Entity~0 = static create<T extends Entity>(this: new (id: string) => T): T | constructor(readonly id: string) | readonly id: string | equals(other: Entity): boolean | protected abstract kind(): string
  s:packages/core/src/repository.ts#MemoryRepository~0 = load(id: string): T | store(item: T): void | readonly #items | protected validate(item: T): void
  s:packages/core/src/repository.ts#NotFoundError~0 = constructor(id: string)
  s:packages/core/src/repository.ts#Reader~0 = load(id: string): T
Líneas
  s:apps/web/src/orders/order-repository.ts#OrderRepository~0 -> s:packages/core/src/repository.ts#MemoryRepository~0 extends
  s:apps/web/src/orders/order-repository.ts#OrderRepository~0 -> s:packages/core/src/repository.ts#Reader~0 implements
  s:apps/web/src/orders/order.ts#Order~0 -> s:packages/core/src/entity.ts#Entity~0 extends
  s:packages/core/src/repository.ts#MemoryRepository~0 -> s:packages/core/src/repository.ts#Reader~0 implements
Ocultas: 0 cajas y 0 líneas

## Llamadas desde s:apps/web/src/main.tsx#App~0

Grupos
  g:apps/web/src
  g:apps/web/src/format
  g:apps/web/src/orders
  g:packages
  g:packages/core/src
  g:packages/ui/src
  g:packages/ui/src/icons
Cajas
  s:apps/web/src/format/money.ts#money~0 en g:apps/web/src/format
  s:apps/web/src/main.tsx#App~0 en g:apps/web/src
  s:apps/web/src/orders/customer.ts#Customer.discount~0 en g:apps/web/src/orders
  s:apps/web/src/orders/order-repository.ts#OrderRepository.log~0 en g:apps/web/src/orders
  s:apps/web/src/orders/order-repository.ts#OrderRepository.store~0 en g:apps/web/src/orders
  s:apps/web/src/orders/order.ts#Order.total~0 en g:apps/web/src/orders
  s:packages/core/src/entity.ts#Entity.create~0 en g:packages/core/src
  s:packages/core/src/repository.ts#MemoryRepository.store~0 en g:packages/core/src
  s:packages/core/src/repository.ts#MemoryRepository.validate~0 en g:packages/core/src
  s:packages/ui/src/Button.tsx#Button~0 en g:packages/ui/src
  s:packages/ui/src/icons/Spinner.tsx#Spinner~0 en g:packages/ui/src/icons
Líneas
  s:apps/web/src/main.tsx#App~0 -> s:apps/web/src/format/money.ts#money~0 calls
  s:apps/web/src/main.tsx#App~0 -> s:apps/web/src/orders/order-repository.ts#OrderRepository.store~0 calls ambiguous
  s:apps/web/src/main.tsx#App~0 -> s:apps/web/src/orders/order.ts#Order.total~0 calls inferred
  s:apps/web/src/main.tsx#App~0 -> s:packages/core/src/entity.ts#Entity.create~0 calls
  s:apps/web/src/main.tsx#App~0 -> s:packages/core/src/repository.ts#MemoryRepository.store~0 calls ambiguous
  s:apps/web/src/main.tsx#App~0 -> s:packages/ui/src/Button.tsx#Button~0 calls
  s:apps/web/src/main.tsx#App~0 -> s:packages/ui/src/icons/Spinner.tsx#Spinner~0 calls
  s:apps/web/src/orders/order-repository.ts#OrderRepository.store~0 -> s:apps/web/src/orders/order-repository.ts#OrderRepository.log~0 calls
  s:apps/web/src/orders/order-repository.ts#OrderRepository.store~0 -> s:packages/core/src/repository.ts#MemoryRepository.store~0 calls
  s:apps/web/src/orders/order.ts#Order.total~0 -> s:apps/web/src/orders/customer.ts#Customer.discount~0 calls inferred
  s:packages/core/src/repository.ts#MemoryRepository.store~0 -> s:packages/core/src/repository.ts#MemoryRepository.validate~0 calls
  s:packages/ui/src/Button.tsx#Button~0 -> s:packages/ui/src/icons/Spinner.tsx#Spinner~0 calls
Ocultas: 0 cajas y 0 líneas

## Arquitectura

Grupos
(nada)
Cajas
  p:apps/web
  p:packages/core
  p:packages/ui
  p:apps/web = Lenguajes: TypeScript | Módulos: 6
  p:packages/core = Lenguajes: TypeScript | Módulos: 3
  p:packages/ui = Lenguajes: TypeScript | Módulos: 3
Líneas
  p:apps/web -> p:packages/core x2
  p:apps/web -> p:packages/ui x2
Ocultas: 0 cajas y 0 líneas

## Ciclos

m:apps/web/src/orders/customer.ts m:apps/web/src/orders/order.ts
