# `cart.ts`

[Índice](../indice.md) · `typescript` · 18 líneas

Sin documentar

## Dependencias

**Lo importan:** [`CartView.tsx`](CartView.tsx.md), [`catalog.ts`](catalog.ts.md), [`index.ts`](index.ts.md)

## Símbolos

### `Item`

Interfaz · Se exporta · [`cart.ts`, línea 1](https://github.com/ada/shop/blob/main/cart.ts#L1-L5)

```typescript
export interface Item
```

Sin documentar

#### `Item.name`

Propiedad · [`cart.ts`, línea 2](https://github.com/ada/shop/blob/main/cart.ts#L2)

```typescript
name: string
```

Sin documentar

#### `Item.price`

Propiedad · [`cart.ts`, línea 3](https://github.com/ada/shop/blob/main/cart.ts#L3)

```typescript
price: number
```

Sin documentar

#### `Item.quantity`

Propiedad · [`cart.ts`, línea 4](https://github.com/ada/shop/blob/main/cart.ts#L4)

```typescript
quantity?: number
```

Sin documentar

### `Cart`

Clase · Se exporta · [`cart.ts`, línea 7](https://github.com/ada/shop/blob/main/cart.ts#L7-L18)

```typescript
export class Cart
```

Sin documentar

**Se llama desde:** [`default`](index.ts.md#default)

#### `Cart.add`

Método · [`cart.ts`, línea 11](https://github.com/ada/shop/blob/main/cart.ts#L11-L13)

```typescript
add(item: Item): void
```

Añade un artículo al carrito.

| Parámetro | Tipo | Descripción |
| --- | --- | --- |
| `item` | `Item` |  |

**Devuelve:** `void`

#### `Cart.total`

Método · [`cart.ts`, línea 15](https://github.com/ada/shop/blob/main/cart.ts#L15-L17)

```typescript
total(): number
```

Sin documentar

**Devuelve:** `number`
