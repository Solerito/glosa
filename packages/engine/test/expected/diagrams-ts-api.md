## Dependencias

Grupos
  g:express
  g:express/controllers
  g:express/routes
  g:fastify
  g:nest
  g:next
  g:next/app
  g:next/app/(public)/status
  g:next/app/api/items/[id]
  g:next/pages/api/legacy
Cajas
  m:client.ts
  m:express/app.ts en g:express
  m:express/controllers/users.ts en g:express/controllers
  m:express/middleware.ts en g:express
  m:express/routes/index.ts en g:express/routes
  m:express/routes/users.ts en g:express/routes
  m:fastify/orders.ts en g:fastify
  m:fastify/server.ts en g:fastify
  m:nest/app.module.ts en g:nest
  m:nest/cats.controller.ts en g:nest
  m:nest/main.ts en g:nest
  m:next/app/(public)/status/route.ts en g:next/app/(public)/status
  m:next/app/api/items/[id]/route.ts en g:next/app/api/items/[id]
  m:next/pages/api/legacy/[...slug].ts en g:next/pages/api/legacy
  x:@nestjs/common
  x:@nestjs/core
  x:axios
  x:express
  x:fastify
Líneas
  m:client.ts -> x:axios
  m:express/app.ts -> m:express/routes/index.ts
  m:express/app.ts -> x:express
  m:express/controllers/users.ts -> x:express
  m:express/middleware.ts -> x:express
  m:express/routes/index.ts -> m:express/routes/users.ts
  m:express/routes/index.ts -> x:express
  m:express/routes/users.ts -> m:express/controllers/users.ts
  m:express/routes/users.ts -> m:express/middleware.ts
  m:express/routes/users.ts -> x:express
  m:fastify/orders.ts -> x:fastify
  m:fastify/server.ts -> m:fastify/orders.ts
  m:fastify/server.ts -> x:fastify
  m:nest/app.module.ts -> m:nest/cats.controller.ts
  m:nest/app.module.ts -> x:@nestjs/common
  m:nest/cats.controller.ts -> x:@nestjs/common
  m:nest/main.ts -> m:nest/app.module.ts
  m:nest/main.ts -> x:@nestjs/core
Ocultas: 0 cajas y 0 líneas

## Clases

Grupos
  g:nest
Cajas
  s:nest/app.module.ts#AppModule~0 en g:nest
  s:nest/cats.controller.ts#CatsController~0 en g:nest
  s:nest/cats.controller.ts#CatsController~0 = findAll() | findOne(id: string) | create() | remove() | count() | private readonly cats
Líneas
(nada)
Ocultas: 0 cajas y 0 líneas

## Arquitectura

Grupos
(nada)
Cajas
  p:
  p:express
  p:fastify
  p:nest
  p:next
  p: = Lenguajes: TypeScript | Módulos: 1
  p:express = Lenguajes: TypeScript | Módulos: 5 | Endpoints: 6
  p:fastify = Lenguajes: TypeScript | Módulos: 2 | Endpoints: 5
  p:nest = Lenguajes: TypeScript | Módulos: 3 | Endpoints: 5
  p:next = Lenguajes: TypeScript | Módulos: 3 | Endpoints: 5
Líneas
(nada)
Ocultas: 0 cajas y 0 líneas

## Ciclos

