## Dependencias

Grupos
  g:services
  g:services/estimates/app
  g:services/notices
  g:src
  g:src/data
  g:src/domain
  g:src/routes
  g:src/services
Cajas
  m:services/estimates/app/__init__.py en g:services/estimates/app
  m:services/estimates/app/catalog.py en g:services/estimates/app
  m:services/estimates/app/main.py en g:services/estimates/app
  m:services/estimates/app/pricing.py en g:services/estimates/app
  m:services/notices/NoticeBoard.cs en g:services/notices
  m:services/notices/NoticeEndpoints.cs en g:services/notices
  m:services/notices/NoticeText.cs en g:services/notices
  m:services/notices/Program.cs en g:services/notices
  m:src/app.ts en g:src
  m:src/data/repository.ts en g:src/data
  m:src/data/store.ts en g:src/data
  m:src/domain/errors.ts en g:src/domain
  m:src/domain/invoice-line.ts en g:src/domain
  m:src/domain/schedule.ts en g:src/domain
  m:src/domain/types.ts en g:src/domain
  m:src/routes/appointments.ts en g:src/routes
  m:src/routes/bikes.ts en g:src/routes
  m:src/routes/invoices.ts en g:src/routes
  m:src/routes/parts.ts en g:src/routes
  m:src/server.ts en g:src
  m:src/services/appointments.ts en g:src/services
  m:src/services/inventory.ts en g:src/services
  m:src/services/invoices.ts en g:src/services
  x:System.Collections.Concurrent
  x:System.Globalization
  x:dataclasses
  x:express
  x:fastapi
  x:pydantic
Líneas
  m:services/estimates/app/catalog.py -> x:dataclasses
  m:services/estimates/app/main.py -> m:services/estimates/app/catalog.py
  m:services/estimates/app/main.py -> m:services/estimates/app/pricing.py
  m:services/estimates/app/main.py -> x:fastapi
  m:services/estimates/app/main.py -> x:pydantic
  m:services/estimates/app/pricing.py -> m:services/estimates/app/catalog.py
  m:services/estimates/app/pricing.py -> x:dataclasses
  m:services/notices/NoticeBoard.cs -> x:System.Collections.Concurrent
  m:services/notices/NoticeEndpoints.cs -> m:services/notices/NoticeBoard.cs
  m:services/notices/NoticeEndpoints.cs -> m:services/notices/NoticeText.cs
  m:services/notices/NoticeText.cs -> x:System.Globalization
  m:services/notices/Program.cs -> m:services/notices/NoticeBoard.cs
  m:services/notices/Program.cs -> m:services/notices/NoticeEndpoints.cs
  m:src/app.ts -> m:src/domain/errors.ts
  m:src/app.ts -> m:src/routes/appointments.ts
  m:src/app.ts -> m:src/routes/bikes.ts
  m:src/app.ts -> m:src/routes/invoices.ts
  m:src/app.ts -> m:src/routes/parts.ts
  m:src/app.ts -> x:express
  m:src/data/repository.ts -> m:src/domain/errors.ts
  m:src/data/store.ts -> m:src/data/repository.ts
  m:src/data/store.ts -> m:src/domain/errors.ts
  m:src/data/store.ts -> m:src/domain/types.ts
  m:src/domain/invoice-line.ts -> m:src/domain/errors.ts
  m:src/domain/invoice-line.ts -> m:src/domain/types.ts
  m:src/domain/schedule.ts -> m:src/domain/errors.ts
  m:src/domain/schedule.ts -> m:src/domain/types.ts
  m:src/routes/appointments.ts -> m:src/domain/errors.ts
  m:src/routes/appointments.ts -> m:src/services/appointments.ts
  m:src/routes/appointments.ts -> m:src/services/invoices.ts
  m:src/routes/appointments.ts -> x:express
  m:src/routes/bikes.ts -> m:src/data/store.ts
  m:src/routes/bikes.ts -> m:src/domain/errors.ts
  m:src/routes/bikes.ts -> x:express
  m:src/routes/invoices.ts -> m:src/data/store.ts
  m:src/routes/invoices.ts -> x:express
  m:src/routes/parts.ts -> m:src/data/store.ts
  m:src/routes/parts.ts -> m:src/services/inventory.ts
  m:src/routes/parts.ts -> x:express
  m:src/server.ts -> m:src/app.ts
  m:src/services/appointments.ts -> m:src/data/store.ts
  m:src/services/appointments.ts -> m:src/domain/errors.ts
  m:src/services/appointments.ts -> m:src/domain/schedule.ts
  m:src/services/appointments.ts -> m:src/domain/types.ts
  m:src/services/appointments.ts -> m:src/services/invoices.ts ciclo
  m:src/services/inventory.ts -> m:src/data/store.ts
  m:src/services/inventory.ts -> m:src/domain/errors.ts
  m:src/services/inventory.ts -> m:src/domain/types.ts
  m:src/services/inventory.ts -> m:src/services/appointments.ts ciclo
  m:src/services/invoices.ts -> m:src/data/store.ts
  m:src/services/invoices.ts -> m:src/domain/invoice-line.ts
  m:src/services/invoices.ts -> m:src/domain/types.ts
  m:src/services/invoices.ts -> m:src/services/inventory.ts ciclo
Ocultas: 0 cajas y 0 líneas

## Clases

Grupos
  g:services
  g:services/estimates/app
  g:services/notices
  g:src
  g:src/data
  g:src/domain
  g:src/services
Cajas
  s:services/estimates/app/catalog.py#Job~0 en g:services/estimates/app
  s:services/estimates/app/main.py#EstimateRequest~0 en g:services/estimates/app
  s:services/estimates/app/pricing.py#EstimateCalculator~0 en g:services/estimates/app
  s:services/estimates/app/pricing.py#Estimate~0 en g:services/estimates/app
  s:services/notices/NoticeBoard.cs#NoticeBoard~0 en g:services/notices
  s:services/notices/NoticeBoard.cs#NoticeRequest~0 en g:services/notices
  s:services/notices/NoticeBoard.cs#Notice~0 en g:services/notices
  s:services/notices/NoticeEndpoints.cs#NoticeEndpoints~0 en g:services/notices
  s:services/notices/NoticeText.cs#NoticeText~0 en g:services/notices
  s:src/data/repository.ts#Repository~0 en g:src/data
  s:src/data/store.ts#BikeRepository~0 en g:src/data
  s:src/data/store.ts#PartRepository~0 en g:src/data
  s:src/domain/errors.ts#WorkshopError~0 en g:src/domain
  s:src/domain/invoice-line.ts#Billable~0 en g:src/domain
  s:src/domain/invoice-line.ts#InvoiceLine~0 en g:src/domain
  s:src/domain/invoice-line.ts#LaborLine~0 en g:src/domain
  s:src/domain/invoice-line.ts#PartLine~0 en g:src/domain
  s:src/domain/types.ts#Appointment~0 en g:src/domain
  s:src/domain/types.ts#Bike~0 en g:src/domain
  s:src/domain/types.ts#Customer~0 en g:src/domain
  s:src/domain/types.ts#Invoice~0 en g:src/domain
  s:src/domain/types.ts#Part~0 en g:src/domain
  s:src/services/appointments.ts#BookingRequest~0 en g:src/services
  s:services/estimates/app/catalog.py#Job~0 = code: str | name: str | minutes: int | materials_cents: int
  s:services/estimates/app/main.py#EstimateRequest~0 = jobs: list[str]
  s:services/estimates/app/pricing.py#EstimateCalculator~0 = def __init__(self, hourly_rate_cents: int = HOURLY_RATE_CENTS) -> None | self.hourly_rate_cents | def labor_cents(self, minutes: int) -> int | def estimate(self, jobs: list[Job]) -> Estimate
  s:services/estimates/app/pricing.py#Estimate~0 = jobs: list[str] | minutes: int | net_cents: int | total_cents: int
  s:services/notices/NoticeBoard.cs#NoticeBoard~0 = public Notice Add(string customerName, string text) | public IReadOnlyList<Notice> All() | public Notice? Find(int id) | private readonly ConcurrentDictionary<int, Notice> notices | private int lastId
  s:services/notices/NoticeBoard.cs#NoticeRequest~0 = string CustomerName | string Brand | int TotalCents
  s:services/notices/NoticeBoard.cs#Notice~0 = int Id | string CustomerName | string Text
  s:services/notices/NoticeEndpoints.cs#NoticeEndpoints~0 = public static IResult List(NoticeBoard board) | public static IResult Find(int id, NoticeBoard board) | public static IResult Create(NoticeRequest request, NoticeBoard board)
  s:services/notices/NoticeText.cs#NoticeText~0 = public static string ReadyBike(string customerName, string brand, int totalCent… | private static string Euros(int cents)
  s:src/data/repository.ts#Repository~0 = constructor(label: string) | add(data: Omit<T, "id">): T | get(id: number): T | all(): T[] | private readonly items | private lastId | private readonly label: string
  s:src/data/store.ts#BikeRepository~0 = lookup(id: number): Bike | lookup(serialNumber: string): Bike | lookup(key: number | string): Bike
  s:src/data/store.ts#PartRepository~0 = take(id: number): Part
  s:src/domain/errors.ts#WorkshopError~0 = readonly status: number | constructor(message: string, status = 400)
  s:src/domain/invoice-line.ts#Billable~0 = readonly description: string | total(): number
  s:src/domain/invoice-line.ts#InvoiceLine~0 = readonly description: string | readonly quantity: number | constructor(description: string, quantity: number) | abstract unitPrice(): number | total(): number
  s:src/domain/invoice-line.ts#LaborLine~0 = static readonly HOURLY_RATE_CENTS | constructor(minutes: number) | unitPrice(): number
  s:src/domain/invoice-line.ts#PartLine~0 = constructor(part: Part, quantity = 1) | unitPrice(): number | private readonly part: Part
  s:src/domain/types.ts#Appointment~0 = id: number | bikeId: number | startsAt: Date | minutes: number | status: AppointmentStatus | partIds: number[]
  s:src/domain/types.ts#Bike~0 = id: number | serialNumber: string | brand: string | owner: Customer
  s:src/domain/types.ts#Customer~0 = name: string | phone: string
  s:src/domain/types.ts#Invoice~0 = id: number | appointmentId: number | lines: { description: string; amountCents: number }[] | netCents: number | totalCents: number | issuedAt: Date
  s:src/domain/types.ts#Part~0 = id: number | sku: string | name: string | priceCents: number | stock: number | minStock: number
  s:src/services/appointments.ts#BookingRequest~0 = bikeId: number | from: Date | minutes: number | partIds?: number[]
Líneas
  s:src/data/store.ts#BikeRepository~0 -> s:src/data/repository.ts#Repository~0 extends
  s:src/data/store.ts#PartRepository~0 -> s:src/data/repository.ts#Repository~0 extends
  s:src/domain/invoice-line.ts#InvoiceLine~0 -> s:src/domain/invoice-line.ts#Billable~0 implements
  s:src/domain/invoice-line.ts#LaborLine~0 -> s:src/domain/invoice-line.ts#InvoiceLine~0 extends
  s:src/domain/invoice-line.ts#PartLine~0 -> s:src/domain/invoice-line.ts#InvoiceLine~0 extends
Ocultas: 0 cajas y 0 líneas

## Llamadas desde s:src/services/appointments.ts#bookAppointment~0

Grupos
  g:src
  g:src/data
  g:src/domain
  g:src/routes
  g:src/services
Cajas
  s:src/data/repository.ts#Repository.all~0 en g:src/data
  s:src/data/repository.ts#Repository.get~0 en g:src/data
  s:src/data/store.ts#BikeRepository.lookup~0 en g:src/data
  s:src/domain/errors.ts#WorkshopError~0 en g:src/domain
  s:src/domain/schedule.ts#findNextSlot~0 en g:src/domain
  s:src/domain/schedule.ts#overlaps~0 en g:src/domain
  s:src/routes/appointments.ts#createAppointment~0 en g:src/routes
  s:src/services/appointments.ts#bookAppointment~0 en g:src/services
Líneas
  s:src/data/repository.ts#Repository.get~0 -> s:src/domain/errors.ts#WorkshopError~0 instantiates
  s:src/data/store.ts#BikeRepository.lookup~0 -> s:src/data/repository.ts#Repository.all~0 calls
  s:src/data/store.ts#BikeRepository.lookup~0 -> s:src/data/repository.ts#Repository.get~0 calls
  s:src/data/store.ts#BikeRepository.lookup~0 -> s:src/domain/errors.ts#WorkshopError~0 instantiates
  s:src/domain/schedule.ts#findNextSlot~0 -> s:src/domain/errors.ts#WorkshopError~0 instantiates
  s:src/domain/schedule.ts#findNextSlot~0 -> s:src/domain/schedule.ts#overlaps~0 calls
  s:src/routes/appointments.ts#createAppointment~0 -> s:src/domain/errors.ts#WorkshopError~0 instantiates
  s:src/routes/appointments.ts#createAppointment~0 -> s:src/services/appointments.ts#bookAppointment~0 calls
  s:src/services/appointments.ts#bookAppointment~0 -> s:src/data/repository.ts#Repository.all~0 calls inferred
  s:src/services/appointments.ts#bookAppointment~0 -> s:src/data/store.ts#BikeRepository.lookup~0 calls inferred
  s:src/services/appointments.ts#bookAppointment~0 -> s:src/domain/errors.ts#WorkshopError~0 instantiates
  s:src/services/appointments.ts#bookAppointment~0 -> s:src/domain/schedule.ts#findNextSlot~0 calls
Ocultas: 0 cajas y 0 líneas

## Arquitectura

Grupos
  docker
Cajas
  d:db en docker
  p:
  p:services/estimates
  p:services/notices
  p: = Lenguajes: TypeScript | Módulos: 15 | Endpoints: 11 | Tablas: 5
  p:services/estimates = Lenguajes: Python | Módulos: 4 | Endpoints: 2
  p:services/notices = Lenguajes: C# | Módulos: 4 | Endpoints: 3
Líneas
(nada)
Ocultas: 0 cajas y 0 líneas

## Ciclos

m:src/services/appointments.ts m:src/services/inventory.ts m:src/services/invoices.ts
