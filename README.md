# Maitén — Sistema de gestión

Sistema de gestión para **Maitén** (cosmética e higiene animal): stock, ventas,
consignaciones, cuentas corrientes y contabilidad interna. Reemplaza al prototipo
HTML monolítico heredado (ver [`docs/legacy/`](docs/legacy/) y
[`docs/revision-inicial.html`](docs/revision-inicial.html)).

## Stack

| Capa | Tecnología |
| --- | --- |
| Framework | Next.js 16 (App Router) + TypeScript |
| UI | Tailwind CSS v4 + shadcn/ui |
| Base de datos | Supabase (PostgreSQL) |
| ORM / migraciones | Drizzle ORM + drizzle-kit |
| Auth | Supabase Auth (cookies vía `@supabase/ssr`) |
| Datos en cliente | TanStack Query |
| Validación | Zod |
| Hosting | Vercel |

## Puesta en marcha

### 1. Dependencias

```bash
pnpm install
```

### 2. Variables de entorno

```bash
cp .env.example .env.local
```

Completá `.env.local` con los datos de tu proyecto Supabase (Project Settings →
API y → Database) y tu `ANTHROPIC_API_KEY`.

### 3. Base de datos

```bash
pnpm db:generate   # genera el SQL de migración a partir de src/db/schema.ts
pnpm db:migrate    # lo aplica sobre Supabase
```

Luego, en el **SQL Editor** de Supabase, corré [`supabase/setup.sql`](supabase/setup.sql)
(vincula `perfiles` con `auth.users`, activa RLS y crea las políticas por rol).

### 4. Usuario admin

En Supabase → Authentication → Users → *Add user*. Después, en el SQL Editor:

```sql
update public.perfiles set rol = 'admin'
where id = (select id from auth.users where email = 'TU_EMAIL');
```

### 5. Desarrollo

```bash
pnpm dev
```

## Scripts

| Script | Qué hace |
| --- | --- |
| `pnpm dev` | Servidor de desarrollo |
| `pnpm build` / `pnpm start` | Build de producción y arranque |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm db:generate` | Genera migración desde el schema |
| `pnpm db:migrate` | Aplica migraciones |
| `pnpm db:push` | Empuja el schema sin archivo de migración (solo dev) |
| `pnpm db:studio` | Drizzle Studio |

## Deploy en Vercel

1. Importá el repo en Vercel (framework detectado: Next.js).
2. Cargá en *Environment Variables* las mismas claves de `.env.local`.
3. Cada push a `main` deploya a producción; cada PR genera un *preview*.

## Estructura

```
src/
  app/
    (auth)/login/     # login público (server action + form)
    (app)/            # área protegida: layout verifica sesión
    providers.tsx     # TanStack Query
  components/
    app-shell.tsx     # topbar + sidebar
    ui/               # shadcn/ui
  db/
    schema.ts         # esquema Drizzle (fuente de verdad del modelo)
    index.ts          # cliente Drizzle (solo servidor)
  lib/
    env.ts            # validación de env públicas con Zod
    supabase/         # clients: browser / server / middleware
  middleware.ts       # refresco de sesión + protección de rutas
supabase/setup.sql    # FK a auth.users, RLS y políticas por rol
docs/                 # revisión inicial + prototipo legacy
```

## Estado

**Deployado:** <https://maitensistema.vercel.app> — cada push a `main` deploya
a producción.

**Fase 2 — completa.** Sobre la base de la Fase 1 (auth, sesión, shell, módulo
Productos) se construyeron Rubros, Clientes, Proveedores, Movimientos (motor de
stock), Panel de stock, Ficha de producto, Cuentas corrientes, Reportes,
Consignaciones y Contabilidad (partida doble automática).
Ver [`docs/fase-2-estado.md`](docs/fase-2-estado.md) para el detalle.

**Fase 3 — en curso.**
- ✅ **P0**: Insumos, Recetas y Órdenes de producción (cierra el circuito de stock).
- ✅ **UI**: sidebar con iconos + ruta activa, dashboard con KPIs.
- ✅ **M**: usuarios (`/config/usuarios`) y recupero de contraseña.
- ⏸️ **N** (IA de análisis): pausado.
- 📝 **O** (Tiendanube) y **P** (AFIP): diseñados, ver
  [`docs/tiendanube-diseno.md`](docs/tiendanube-diseno.md) y
  [`docs/afip-diseno.md`](docs/afip-diseno.md).

Detalle en [`docs/fase-3-estado.md`](docs/fase-3-estado.md).

### Configuración de Supabase Auth (para invitaciones y recupero)

En el dashboard de Supabase → **Authentication → URL Configuration**:
- **Site URL**: `https://maitensistema.vercel.app`
- **Redirect URLs**: agregar `https://maitensistema.vercel.app/auth/callback`
  y `http://localhost:3000/auth/callback`

El email nativo de Supabase está limitado (~2-4/hora). Para producción,
conectar un SMTP propio (Resend tiene tier gratis).

> Nota: `pnpm db:migrate` usa `scripts/db-migrate.ts` (no `drizzle-kit migrate`,
> que falla en silencio con este pooler). `drizzle-kit generate` se usa igual.

Estado por módulo:

- ✅ **Productos** (Fase 1)
- ✅ **Rubros** — `/config/rubros`
- ✅ **Clientes** — `/clientes`
- ✅ **Proveedores** — `/proveedores`
- ✅ **Movimientos (motor de stock)** — `/movimientos`
- ✅ **Panel de stock** — `/stock`
- ✅ **Ficha de producto (historial/resumen)** — `/productos/[id]`
- ✅ **Cuentas corrientes** — `/cc-clientes`, `/cc-proveedores`
- ✅ **Reporte económico** — `/reportes`
- ✅ **Consignaciones** — `/consignaciones`
- ✅ **Contabilidad** — `/contabilidad` (plan de cuentas, balance, resultados, asientos)

La lista completa y decisiones tomadas está en
[`docs/fase-2-estado.md`](docs/fase-2-estado.md) y en la pantalla `Inicio`.
La implementación de contabilidad se documenta en
[`docs/contabilidad-diseno.md`](docs/contabilidad-diseno.md).

## Adendas v1.9 y v1.10 — Tesorería, Proveedores y Facturación

Rutas: `/tesoreria`, `/facturacion`, `/config/reglas-conciliacion` y
`/finanzas/iva`. Los formularios de factura y NC se comparten con Movimientos.
Los comprobantes con CAE conservan sus datos; los intentos de emisión guardados
permiten recuperar una respuesta de ARCA sin volver a emitir. Abrir una emisión
pendiente y recuperarla con los mismos datos; no reemplazarla por otra solicitud.

### Migración y publicación

1. Verificar el respaldo y ejecutar `pnpm db:migrate` antes de publicar el código.
   `0013_tesoreria_facturacion` crea documentos, cuentas, reglas, políticas de
   lectura y el bucket privado para PDF de proveedores.
2. Los asientos históricos se conservan y se agregan reclasificaciones de ventas
   no efectivas a Deudores y compras a Proveedores/Insumos. Las antiguas cuentas
   5.1.2/3/4 conservan sus movimientos con códigos 5.3.1/2/3; los códigos 5.1.2/3/4
   se asignan a Alquileres, Servicios y Honorarios.
3. Las compras históricas con proveedor se migran a comprobantes sin respaldo
   con referencia MIG-. Completar desde “Llegó la factura”, sin duplicar deuda.
   El proveedor exacto “Droguería del Sur (test cc)” queda inactivo conservando
   sus registros de auditoría.
4. Revisar la apertura con Nati/Lautaro en Tesorería → Asiento manual / apertura
   (admin). No se inventan saldos ni se cobran transferencias históricas: cargar
   los recibos retroactivos o realizar la apertura acordada.
5. Los correos utilizan `RESEND_API_KEY` y `RESEND_FROM`; ARCA conserva las
   variables y el certificado existentes. Los fallos de envío se guardan.

La recepción de insumos registra stock/PPP; su factura se carga en Tesorería.
Producción transfiere materia prima a mercadería y no supone un pago a fábrica:
la factura de fabricación también se carga en Tesorería, según v1.9 hasta la
futura v1.8. Costos fijos es presupuesto por rubro; el resultado usa gastos reales
devengados.

El importador lee el XLS BIFF del BBVA y XLSX/CSV con Fecha, Concepto o
Descripción, Crédito/Débito o Importe, y Saldo opcional. Los egresos son negativos.
Tarjeta admite ese esquema y carga manual. Mercado Pago permite cobros y pases,
pero su conciliación queda excluida, igual que la valuación mensual de FCI de
segunda etapa, tal como indica la entrega.

### Verificación

- `pnpm test`: PostgreSQL aislado en memoria; migración, recibos, comisiones,
  créditos, facturas mixtas, NC/ND, FIFO, recuperación de CAE simulado, pagos,
  contraasientos, IVA/devengado, BBVA y PDF multipágina.
- `pnpm typecheck`, `pnpm lint`, `pnpm build` y `pnpm db:generate`.
- Las pruebas no cargan `.env.local`, no escriben en Supabase, no piden CAE reales
  ni envían correos. El puerto local 54329 debe estar libre.
