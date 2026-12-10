-- ─────────────────────────────────────────────────────────────
-- Setup Supabase para Maitén — correr en el SQL Editor
-- DESPUÉS de aplicar las migraciones de Drizzle (pnpm db:migrate).
--
-- Hace 3 cosas:
--   1. Vincula la tabla `perfiles` con `auth.users` (FK + trigger de alta).
--   2. Activa Row Level Security en todas las tablas de negocio.
--   3. Define políticas: cualquier usuario autenticado lee; escribe
--      según su rol en `perfiles`.
-- ─────────────────────────────────────────────────────────────

-- 1. perfiles <-> auth.users ----------------------------------------------------

alter table public.perfiles
  drop constraint if exists perfiles_id_fkey,
  add constraint perfiles_id_fkey
    foreign key (id) references auth.users (id) on delete cascade;

-- Al crearse un usuario en Auth, se crea su fila en perfiles (rol 'lectura').
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.perfiles (id, nombre, rol)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'nombre', new.email), 'lectura')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Helpers de rol -------------------------------------------------------------

create or replace function public.rol_actual()
returns text
language sql
stable
security definer set search_path = ''
as $$
  select rol::text from public.perfiles where id = auth.uid();
$$;

create or replace function public.puede_escribir()
returns boolean
language sql
stable
as $$
  select public.rol_actual() in ('admin', 'ventas');
$$;

-- 2 + 3. RLS + políticas ---------------------------------------------------------

do $$
declare
  t text;
  tablas text[] := array[
    'perfiles', 'rubros', 'proveedores', 'clientes', 'productos',
    'recetas', 'receta_lineas', 'lotes',
    'compras_insumo', 'compra_insumo_lineas', 'bajas_insumo',
    'precios_fabricacion', 'ordenes_produccion', 'orden_lineas',
    'stock_lotes', 'movimientos', 'movimiento_items', 'movimiento_item_lotes',
    'consignaciones', 'plan_cuentas', 'asientos', 'asiento_lineas',
    'costos_fijos', 'precios_venta', 'cc_movimientos',
    'sugerencias', 'sugerencia_comentarios', 'sugerencia_archivos',
    'sugerencia_lecturas', 'cliente_auditoria',
    'auditoria'
  ];
begin
  foreach t in array tablas loop
    execute format('alter table public.%I enable row level security;', t);

    execute format('drop policy if exists "lee autenticado" on public.%I;', t);
    execute format(
      'create policy "lee autenticado" on public.%I for select to authenticated using (true);',
      t
    );

    execute format('drop policy if exists "escribe segun rol" on public.%I;', t);
    execute format(
      'create policy "escribe segun rol" on public.%I for all to authenticated using (public.puede_escribir()) with check (public.puede_escribir());',
      t
    );
  end loop;
end $$;

-- Cada quien puede leer y editar su propio perfil; solo admin cambia roles ajenos.
drop policy if exists "escribe segun rol" on public.perfiles;
drop policy if exists "perfil propio" on public.perfiles;
create policy "perfil propio" on public.perfiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "admin gestiona perfiles" on public.perfiles;
create policy "admin gestiona perfiles" on public.perfiles
  for all to authenticated
  using (public.rol_actual() = 'admin')
  with check (public.rol_actual() = 'admin');

-- 4. Storage: bucket privado `productos` + políticas -------------------------

insert into storage.buckets (id, name, public)
values ('productos', 'productos', false)
on conflict (id) do nothing;

drop policy if exists "productos lee autenticado" on storage.objects;
create policy "productos lee autenticado" on storage.objects
  for select to authenticated
  using (bucket_id = 'productos');

drop policy if exists "productos escribe segun rol" on storage.objects;
create policy "productos escribe segun rol" on storage.objects
  for all to authenticated
  using (bucket_id = 'productos' and public.puede_escribir())
  with check (bucket_id = 'productos' and public.puede_escribir());

-- ─────────────────────────────────────────────────────────────
-- Después de correr esto:
--   1. Authentication → Users → Add user  (creá tu usuario admin).
--   2. Volvé acá y corré:
--        update public.perfiles set rol = 'admin'
--        where id = (select id from auth.users where email = 'TU_EMAIL');
--   3. (opcional) pnpm db:seed  para cargar rubros y productos de ejemplo.
-- ─────────────────────────────────────────────────────────────
