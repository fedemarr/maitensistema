import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  uniqueIndex,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/* ─────────────────────────────────────────────────────────────
 * Esquema — Fase 4 (spec funcional Maitén v1.0).
 * Modelo de stock: entradas − salidas, FIFO por lote, PPP móvil por producto.
 * Ver docs/fase-4-plan.md y docs/ESPECIFICACION_SISTEMA_MAITEN.md.
 *
 * Convención: TS camelCase, Postgres snake_case (casing en drizzle.config.ts).
 * Montos: numeric(14,2) como string. Cantidades físicas: numeric(14,4).
 * ───────────────────────────────────────────────────────────── */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

const money = (name: string) =>
  numeric(name, { precision: 14, scale: 2 }).notNull().default("0");
const qty = (name: string) =>
  numeric(name, { precision: 14, scale: 4 }).notNull().default("0");

/* ── Enums ──────────────────────────────────────────────────── */

export const rolUsuario = pgEnum("rol_usuario", ["admin", "ventas", "lectura"]);

export const tipoCliente = pgEnum("tipo_cliente", [
  "particular",
  "veterinaria",
  "pet_shop",
  "distribuidor",
  "marca_aliada",
  "prensa_influencer",
  "groomer",
]);

/** Condición frente al IVA del cliente (AFIP/ARCA). Define el tipo de
 * comprobante: responsable_inscripto → Factura A; el resto → Factura B. */
export const condicionIvaCliente = pgEnum("condicion_iva_cliente", [
  "responsable_inscripto",
  "monotributo",
  "exento",
  "consumidor_final",
]);

export const unidadInsumo = pgEnum("unidad_insumo", ["kg", "u"]);

export const motivoBaja = pgEnum("motivo_baja_insumo", [
  "vencido",
  "secado",
  "no_reutilizable",
  "rotura",
  "ajuste_inventario",
]);

export const estadoOrden = pgEnum("estado_orden_produccion", [
  "planificada",
  "cerrada",
  "anulada",
]);

export const medioPago = pgEnum("medio_pago", [
  "efectivo",
  "transferencia",
  "mercado_pago",
  "tienda_nube",
  "credito",
]);

/**
 * Tipos de movimiento (spec §3.5). El tipo define solo: si descuenta stock y
 * cómo impacta el EERR. `produccion` la genera Producción, no el usuario.
 */
export const tipoMovimiento = pgEnum("tipo_movimiento", [
  "venta",
  "venta_consignacion",
  "consignacion",
  "devolucion_consignacion",
  "canje",
  "presentacion",
  "regalo",
  "rotura",
  "sorteo",
  "tester",
  "co_branding",
  "influencer",
  "prueba",
  "ajuste",
  "produccion",
]);

export const tipoCuenta = pgEnum("tipo_cuenta", [
  "activo",
  "pasivo",
  "pn",
  "rpos",
  "rneg",
]);

export const categoriaCostoFijo = pgEnum("categoria_costo_fijo", [
  "alquiler",
  "sueldos",
  "servicios",
  "impuestos",
  "marketing",
  "seguros",
  "otros",
]);

/** Dos listas de precio (D-04): retail y mayorista. */
export const tipoListaPrecio = pgEnum("tipo_lista_precio", [
  "retail",
  "mayorista",
]);

export const entidadCc = pgEnum("entidad_cc", ["cliente", "proveedor"]);

export const origenCc = pgEnum("origen_cc", [
  "venta_credito",
  "compra_credito",
  "cobro",
  "pago",
  "ajuste",
]);

/* ── Perfiles / catálogo base ──────────────────────────────── */

export const perfiles = pgTable("perfiles", {
  id: uuid("id").primaryKey(), // = auth.users.id (FK en setup.sql)
  nombre: text("nombre").notNull(),
  rol: rolUsuario("rol").notNull().default("lectura"),
  activo: boolean("activo").notNull().default(true),
  ...timestamps,
});

export const rubros = pgTable("rubros", {
  id: uuid("id").primaryKey().defaultRandom(),
  nombre: text("nombre").notNull().unique(),
  tipo: text("tipo").notNull().default("GASTO"),
  cuentaContableId: uuid("cuenta_contable_id")
    .notNull()
    .references((): AnyPgColumn => planCuentas.id),
  activo: boolean("activo").notNull().default(true),
  ...timestamps,
});

export const proveedores = pgTable(
  "proveedores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nombre: text("nombre").notNull(),
    nombreFantasia: text("nombre_fantasia"),
    condicionIva: text("condicion_iva")
      .notNull()
      .default("responsable_inscripto"),
    domicilio: text("domicilio"),
    /** Par provincia / localidad compartido con Clientes y Seguimiento (v1.13 D-99). */
    provincia: text("provincia"),
    localidad: text("localidad"),
    contactoNombre: text("contacto_nombre"),
    contactoRol: text("contacto_rol"),
    mailPago: text("mail_pago"),
    rubroHabitualId: uuid("rubro_habitual_id").references(() => rubros.id),
    plazoDias: integer("plazo_dias").notNull().default(0),
    formaPago: text("forma_pago").notNull().default("transferencia"),
    socia: text("socia"),
    cbu: text("cbu"),
    alias: text("alias"),
    banco: text("banco"),
    titular: text("titular"),
    cuit: text("cuit"),
    email: text("email"),
    telefono: text("telefono"),
    notas: text("notas"),
    activo: boolean("activo").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("proveedores_cuit_unico")
      .on(sql`regexp_replace(${t.cuit}, '\\D', '', 'g')`)
      .where(sql`${t.cuit} is not null and ${t.cuit} <> ''`),
  ],
);

/**
 * Cliente (adenda v1.4): dato maestro con tres caras — fiscal (lo que va en
 * la factura), comercial y de contacto. En pantalla se muestra
 * `nombre_fantasia ?? razon_social` (D-26). Nunca se borra: se desactiva
 * (D-31). Cada alta/edición deja su rastro campo por campo en
 * `cliente_auditoria`.
 */
export const clientes = pgTable(
  "clientes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Lo que va en la factura. Particular: nombre y apellido. */
    razonSocial: text("razon_social").notNull(),
    nombreFantasia: text("nombre_fantasia"),
    tipo: tipoCliente("tipo").notNull().default("particular"),
    /** "cuit" | "dni" | "sin_doc" */
    docTipo: text("doc_tipo").notNull().default("sin_doc"),
    /** Solo dígitos. Nulo con "sin_doc". */
    docNumero: text("doc_numero"),
    condicionIva: condicionIvaCliente("condicion_iva")
      .notNull()
      .default("consumidor_final"),
    domCalle: text("dom_calle"),
    domLocalidad: text("dom_localidad"),
    domProvincia: text("dom_provincia"),
    domCp: text("dom_cp"),
    contactoNombre: text("contacto_nombre"),
    contactoRol: text("contacto_rol"),
    telefono: text("telefono"),
    mailContacto: text("mail_contacto"),
    /** Si está vacío, la factura va al de contacto. */
    mailFacturacion: text("mail_facturacion"),
    direccionEntrega: text("direccion_entrega"),
    /** "contado" | "cta_cte" — informativo, avisa y no bloquea (D-28). */
    condicionPago: text("condicion_pago").notNull().default("contado"),
    plazoDias: integer("plazo_dias"),
    canal: text("canal"),
    sociaResponsable: text("socia_responsable"),
    notas: text("notas"),
    padronConsultadoEl: timestamp("padron_consultado_el", {
      withTimezone: true,
    }),
    activo: boolean("activo").notNull().default(true),
    creadoPor: uuid("creado_por").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    modificadoPor: uuid("modificado_por").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("clientes_doc_unico")
      .on(t.docTipo, t.docNumero)
      .where(sql`${t.docTipo} <> 'sin_doc'`),
  ],
);

/** Historial de cambios de un cliente, campo por campo (adenda v1.4 §5.3). */
export const clienteAuditoria = pgTable(
  "cliente_auditoria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => clientes.id, { onDelete: "cascade" }),
    usuarioId: uuid("usuario_id").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    campo: text("campo").notNull(),
    valorAnterior: text("valor_anterior"),
    valorNuevo: text("valor_nuevo"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("cliente_auditoria_cliente_idx").on(t.clienteId, t.createdAt)],
);

/* ── Productos e insumos ───────────────────────────────────── */

/**
 * Un producto es su presentación (no hay variantes). Un insumo es un producto
 * con `es_insumo = true` y usa las columnas de insumo (reutilizable, vence,
 * unidad). `ppp` lo mantienen Producción (terminados) y las compras (insumos).
 */
export const productos = pgTable("productos", {
  id: uuid("id").primaryKey().defaultRandom(),
  sku: text("sku").notNull().unique(),
  nombre: text("nombre").notNull(),
  rubroId: uuid("rubro_id").references(() => rubros.id, {
    onDelete: "set null",
  }),
  presentacion: text("presentacion"), // "250 ml" / "60 g"
  stockMinimo: integer("stock_minimo").notNull().default(0),
  vidaUtilMeses: integer("vida_util_meses"),
  online: boolean("online").notNull().default(false),
  esInsumo: boolean("es_insumo").notNull().default(false),
  activo: boolean("activo").notNull().default(true),
  /** Costo promedio ponderado móvil (terminado: por Producción; insumo: por compras). */
  ppp: money("ppp"),
  fotoPath: text("foto_path"),
  // Solo insumos:
  reutilizable: boolean("reutilizable").notNull().default(false),
  vence: boolean("vence").notNull().default(false),
  unidad: unidadInsumo("unidad"),
  // Mapeo con Tiendanube (se completa al vincular o en el primer match por SKU).
  tiendanubeProductId: text("tiendanube_product_id"),
  tiendanubeVariantId: text("tiendanube_variant_id"),
  /** Stock del insumo (materializado: Σ compras − consumos de órdenes − bajas). */
  stockInsumo: qty("stock_insumo"),
  proveedorHabitualId: uuid("proveedor_habitual_id").references(
    () => proveedores.id,
    { onDelete: "set null" },
  ),
  ...timestamps,
});

/* ── Recetas (físico puro, versionadas con vigencia) ───────── */

export const configuracionStock = pgTable("configuracion_stock", {
  id: integer("id").primaryKey().default(1),
  umbralAmarilloDias: integer("umbral_amarillo_dias").notNull().default(90),
  umbralRojoDias: integer("umbral_rojo_dias").notNull().default(30),
  vencidoBloquea: boolean("vencido_bloquea").notNull().default(true),
  elaboracionOrigen: text("elaboracion_origen")
    .notNull()
    .default("CIERRE_ORDEN"),
});

export const motivosAjuste = pgTable("motivos_ajuste", {
  id: uuid("id").primaryKey().defaultRandom(),
  nombre: text("nombre").notNull().unique(),
  tratamiento: text("tratamiento").notNull(),
  cuentaContableId: uuid("cuenta_contable_id").references(
    (): AnyPgColumn => planCuentas.id,
  ),
  activo: boolean("activo").notNull().default(true),
});

export const conteosStock = pgTable("conteos_stock", {
  id: uuid("id").primaryKey().defaultRandom(),
  fecha: date("fecha").notNull(),
  usuarioId: uuid("usuario_id")
    .notNull()
    .references(() => perfiles.id),
  tipo: text("tipo").notNull(),
  productoId: uuid("producto_id").references((): AnyPgColumn => productos.id),
  loteId: uuid("lote_id").references((): AnyPgColumn => lotes.id),
  estado: text("estado").notNull().default("BORRADOR"),
  lotesContados: integer("lotes_contados").notNull().default(0),
  lotesConDiferencia: integer("lotes_con_diferencia").notNull().default(0),
  faltanteU: integer("faltante_u").notNull().default(0),
  sobranteU: integer("sobrante_u").notNull().default(0),
  impacto: money("impacto"),
  asientoId: uuid("asiento_id").references((): AnyPgColumn => asientos.id),
  confirmadoEn: timestamp("confirmado_en", { withTimezone: true }),
  destinoBaja: text("destino_baja"),
  retirarConsignacion: boolean("retirar_consignacion").notNull().default(false),
  ...timestamps,
});

export const conteoLineas = pgTable(
  "conteo_lineas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conteoId: uuid("conteo_id")
      .notNull()
      .references(() => conteosStock.id),
    productoId: uuid("producto_id")
      .notNull()
      .references((): AnyPgColumn => productos.id),
    loteId: uuid("lote_id")
      .notNull()
      .references((): AnyPgColumn => lotes.id),
    segunSistema: integer("segun_sistema").notNull(),
    contado: integer("contado"),
    diferencia: integer("diferencia"),
    motivoId: uuid("motivo_id").references(() => motivosAjuste.id),
    nota: text("nota"),
    ppp: money("ppp"),
    movimientoId: uuid("movimiento_id").references(
      (): AnyPgColumn => movimientos.id,
    ),
  },
  (t) => [
    uniqueIndex("conteo_linea_lote").on(t.conteoId, t.productoId, t.loteId),
    check("conteo_no_negativo", sql`${t.contado} is null or ${t.contado} >= 0`),
  ],
);

export const recetas = pgTable("recetas", {
  id: uuid("id").primaryKey().defaultRandom(),
  productoId: uuid("producto_id")
    .notNull()
    .references(() => productos.id, { onDelete: "cascade" }),
  numero: integer("numero").notNull().default(1),
  vigenteDesde: date("vigente_desde").notNull().defaultNow(),
  vigenteHasta: date("vigente_hasta"), // null = vigente
  notas: text("notas"),
  ...timestamps,
});

export const recetaLineas = pgTable("receta_lineas", {
  id: uuid("id").primaryKey().defaultRandom(),
  recetaId: uuid("receta_id")
    .notNull()
    .references(() => recetas.id, { onDelete: "cascade" }),
  insumoId: uuid("insumo_id")
    .notNull()
    .references(() => productos.id, { onDelete: "restrict" }),
  cantidadPorUnidad: qty("cantidad_por_unidad"),
  unidad: unidadInsumo("unidad").notNull().default("kg"),
});

/* ── Lotes (dato maestro) ──────────────────────────────────── */

export const lotes = pgTable("lotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  nombre: text("nombre").notNull().unique(),
  fecha: date("fecha").notNull().defaultNow(),
  fechaElaboracion: date("fecha_elaboracion"),
  fechaVencimiento: date("fecha_vencimiento"),
  vencimientoOrigen: text("vencimiento_origen").notNull().default("PENDIENTE"),
  vencimientoMotivo: text("vencimiento_motivo"),
  /** Un lote puede abarcar los dos productos. */
  productoId: uuid("producto_id").references(() => productos.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

/* ── Compras y bajas de insumos ────────────────────────────── */

export const comprasInsumo = pgTable("compras_insumo", {
  id: uuid("id").primaryKey().defaultRandom(),
  fecha: date("fecha").notNull().defaultNow(),
  proveedorId: uuid("proveedor_id").references(() => proveedores.id, {
    onDelete: "set null",
  }),
  loteId: uuid("lote_id").references(() => lotes.id, { onDelete: "set null" }),
  total: money("total"),
  /** Si es "credito", registra el saldo en la cuenta corriente del proveedor. */
  medioPago: medioPago("medio_pago").notNull().default("efectivo"),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const compraInsumoLineas = pgTable("compra_insumo_lineas", {
  id: uuid("id").primaryKey().defaultRandom(),
  compraId: uuid("compra_id")
    .notNull()
    .references(() => comprasInsumo.id, { onDelete: "cascade" }),
  insumoId: uuid("insumo_id")
    .notNull()
    .references(() => productos.id, { onDelete: "restrict" }),
  cantidad: qty("cantidad"),
  costoTotal: money("costo_total"),
  costoUnitario: money("costo_unitario"),
  vencimiento: date("vencimiento"),
});

export const bajasInsumo = pgTable("bajas_insumo", {
  id: uuid("id").primaryKey().defaultRandom(),
  fecha: date("fecha").notNull().defaultNow(),
  insumoId: uuid("insumo_id")
    .notNull()
    .references(() => productos.id, { onDelete: "restrict" }),
  cantidad: qty("cantidad"),
  motivo: motivoBaja("motivo").notNull(),
  monto: money("monto"), // cantidad × ppp al momento de la baja
  loteId: uuid("lote_id").references(() => lotes.id, { onDelete: "set null" }),
  /** Seteado si la baja fue automática al cerrar una orden (sobrante). */
  ordenId: uuid("orden_id").references(
    (): AnyPgColumn => ordenesProduccion.id,
    {
      onDelete: "set null",
    },
  ),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

/* ── Producción ────────────────────────────────────────────── */

/**
 * Tarifario de la fábrica: precio por unidad y por producto, sin IVA (spec
 * v1.2 §3.3). Versionado con vigencia; la orden lee el vigente a su fecha y
 * lo congela, nunca lo escribe.
 */
export const preciosFabricacion = pgTable("precios_fabricacion", {
  id: uuid("id").primaryKey().defaultRandom(),
  productoId: uuid("producto_id")
    .notNull()
    .references(() => productos.id, { onDelete: "cascade" }),
  /** Lo que cobra la fábrica por cada unidad de este producto (sin IVA). */
  precioUnitario: money("precio_unitario"),
  vigenteDesde: date("vigente_desde").notNull().defaultNow(),
  vigenteHasta: date("vigente_hasta"),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

/**
 * Mínimo de compra por orden que exige la fábrica (sin IVA). Una fila por
 * vigencia; nunca se edita ni se borra (spec v1.2 §3.3).
 */
export const minimoCompraFabrica = pgTable("minimo_compra_fabrica", {
  id: uuid("id").primaryKey().defaultRandom(),
  monto: money("monto"),
  vigenteDesde: date("vigente_desde").notNull().defaultNow(),
  vigenteHasta: date("vigente_hasta"),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const ordenesProduccion = pgTable("ordenes_produccion", {
  id: uuid("id").primaryKey().defaultRandom(),
  productoId: uuid("producto_id")
    .notNull()
    .references(() => productos.id, { onDelete: "restrict" }),
  loteId: uuid("lote_id")
    .notNull()
    .references(() => lotes.id, { onDelete: "restrict" }),
  recetaId: uuid("receta_id")
    .notNull()
    .references(() => recetas.id, { onDelete: "restrict" }),
  estado: estadoOrden("estado").notNull().default("planificada"),
  fechaPrevista: date("fecha_prevista").notNull().defaultNow(),
  fechaCierre: date("fecha_cierre"),
  unidadesPlanificadas: integer("unidades_planificadas").notNull(),
  unidadesObtenidas: integer("unidades_obtenidas"),
  /** Copiados del tarifario/mínimo vigente a `fecha_prevista` (sin IVA). */
  precioFabricacionUnitario: money("precio_fabricacion_unitario"),
  minimoCompraAplicado: money("minimo_compra_aplicado"),
  minimoCompraId: uuid("minimo_compra_id").references(
    () => minimoCompraFabrica.id,
    { onDelete: "set null" },
  ),
  fabricacionCotizada: money("fabricacion_cotizada"),
  fabricacionCobrada: numeric("fabricacion_cobrada", {
    precision: 14,
    scale: 2,
  }),
  costoMp: numeric("costo_mp", { precision: 14, scale: 2 }),
  costoTotal: numeric("costo_total", { precision: 14, scale: 2 }),
  costoUnitario: numeric("costo_unitario", { precision: 14, scale: 2 }),
  desvioMp: money("desvio_mp"),
  desvioFabricacion: money("desvio_fabricacion"),
  movimientoEntradaId: uuid("movimiento_entrada_id").references(
    (): AnyPgColumn => movimientos.id,
    { onDelete: "set null" },
  ),
  notas: text("notas"),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const ordenLineas = pgTable("orden_lineas", {
  id: uuid("id").primaryKey().defaultRandom(),
  ordenId: uuid("orden_id")
    .notNull()
    .references(() => ordenesProduccion.id, { onDelete: "cascade" }),
  insumoId: uuid("insumo_id")
    .notNull()
    .references(() => productos.id, { onDelete: "restrict" }),
  cantidadEstandar: qty("cantidad_estandar"),
  consumoTeorico: qty("consumo_teorico"),
  consumoReal: numeric("consumo_real", { precision: 14, scale: 4 }),
  pppAlCierre: numeric("ppp_al_cierre", { precision: 14, scale: 2 }),
  desvioFisico: qty("desvio_fisico"),
  desvioMonto: money("desvio_monto"),
});

/* ── Stock por lote (materializado, derivado de movimientos) ─ */

export const stockLotes = pgTable(
  "stock_lotes",
  {
    productoId: uuid("producto_id")
      .notNull()
      .references(() => productos.id, { onDelete: "cascade" }),
    loteId: uuid("lote_id")
      .notNull()
      .references(() => lotes.id, { onDelete: "cascade" }),
    unidadesEnDeposito: integer("unidades_en_deposito").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.productoId, t.loteId] }),
    check("stock_lotes_no_negativo", sql`${t.unidadesEnDeposito} >= 0`),
  ],
);

/* ── Movimientos ───────────────────────────────────────────── */

export const movimientos = pgTable("movimientos", {
  id: uuid("id").primaryKey().defaultRandom(),
  fecha: date("fecha").notNull().defaultNow(),
  envioCobradoBruto: money("envio_cobrado_bruto"),
  envioCobradoNeto: money("envio_cobrado_neto"),
  envioDescripcion: text("envio_descripcion"),
  envioCostoTienda: numeric("envio_costo_tienda", { precision: 14, scale: 2 }),
  envioOrigen: text("envio_origen"),
  tiendanubeTotal: numeric("tiendanube_total", { precision: 14, scale: 2 }),
  cobrado: money("cobrado"),
  vence: date("vence"),
  estadoCobro: text("estado_cobro").notNull().default("pendiente"),
  tipo: tipoMovimiento("tipo").notNull(),
  conteoId: uuid("conteo_id").references((): AnyPgColumn => conteosStock.id),
  /** Adenda v1.12: venta / devolución generada por una rendición de consignación. */
  rendicionId: uuid("rendicion_id").references(
    (): AnyPgColumn => rendicionesConsignacion.id,
  ),
  /** Destino prospecto de un Tester / Presentación (adenda v1.13 §6, D-96). */
  prospectoId: uuid("prospecto_id").references(
    (): AnyPgColumn => prospectos.id,
    {
      onDelete: "set null",
    },
  ),
  clienteId: uuid("cliente_id").references(() => clientes.id, {
    onDelete: "set null",
  }),
  medioPago: medioPago("medio_pago"),
  /** "manual" | "tiendanube". `origenExterno` = "tiendanube:<order_id>" (idempotencia). */
  origen: text("origen").notNull().default("manual"),
  origenExterno: text("origen_externo").unique(),
  observaciones: text("observaciones"),
  /** "vigente" | "anulado" | "con_nc_total" (adenda v1.3 §2). */
  estado: text("estado").notNull().default("vigente"),
  /** Nombre/CUIT/condición IVA del cliente al momento de facturar (adenda
   * v1.3 D-25) — congela lo que ARCA autorizó aunque el maestro cambie después. */
  clienteSnapshot: text("cliente_snapshot"),
  /** Adenda v1.5: "pendiente" | "sistema" | "externa" | "sin_comprobante";
   * null en los tipos que no son venta. Ver features/movimientos/lib/facturacion.ts. */
  estadoFacturacion: text("estado_facturacion"),
  /** Quién y cuándo fijó el estado actual (lo muestra la columna Comprobante). */
  facturacionPor: uuid("facturacion_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  facturacionEn: timestamp("facturacion_en", { withTimezone: true }),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const consignaciones = pgTable("consignaciones", {
  id: uuid("id").primaryKey().defaultRandom(),
  fecha: date("fecha").notNull().defaultNow(),
  /** Adenda v1.12: plazo para rendir (antes "vence"; no confundir con el vencimiento del lote). */
  rendirAntesDe: date("rendir_antes_de").notNull(),
  remitoId: uuid("remito_id").references((): AnyPgColumn => remitos.id),
  clienteId: uuid("cliente_id")
    .notNull()
    .references(() => clientes.id, { onDelete: "restrict" }),
  productoId: uuid("producto_id")
    .notNull()
    .references(() => productos.id, { onDelete: "restrict" }),
  loteId: uuid("lote_id")
    .notNull()
    .references(() => lotes.id, { onDelete: "restrict" }),
  entregadas: integer("entregadas").notNull(),
  vendidas: integer("vendidas").notNull().default(0),
  devueltas: integer("devueltas").notNull().default(0),
  movimientoOrigenId: uuid("movimiento_origen_id").references(
    () => movimientos.id,
    { onDelete: "set null" },
  ),
  ...timestamps,
});

export const movimientoItems = pgTable("movimiento_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  movimientoId: uuid("movimiento_id")
    .notNull()
    .references(() => movimientos.id, { onDelete: "cascade" }),
  productoId: uuid("producto_id")
    .notNull()
    .references(() => productos.id, { onDelete: "restrict" }),
  /** Puede ser negativa en ajuste. */
  cantidad: integer("cantidad").notNull(),
  tipoItem: text("tipo_item").notNull().default("PRODUCTO"),
  /** Precio de venta por unidad, SIN IVA (spec v1.2 §1.5). */
  precioNeto: numeric("precio_neto", { precision: 14, scale: 2 }),
  /** Precio por unidad CON IVA (adenda v1.7). Se guardan los dos; `precioAncla`
   * dice cuál tipeó la persona (el otro es un cálculo). Ver features/afip/importes.ts. */
  precioBruto: numeric("precio_bruto", { precision: 14, scale: 2 }),
  precioAncla: text("precio_ancla").notNull().default("neto"),
  ingresoNeto: money("ingreso_neto"),
  costo: money("costo"),
  consignacionId: uuid("consignacion_id").references(() => consignaciones.id, {
    onDelete: "set null",
  }),
  /** Devolución de consignación: true vuelve al depósito; false es baja (no apto, v1.12). */
  apto: boolean("apto"),
});

/* ── Consignaciones v1.12: remitos, rendiciones y configuración ── */

export const remitos = pgTable(
  "remitos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    puntoVenta: integer("punto_venta").notNull(),
    numero: integer("numero").notNull(),
    tipo: text("tipo").notNull().default("X"),
    fecha: date("fecha").notNull(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => clientes.id, { onDelete: "restrict" }),
    movimientoId: uuid("movimiento_id").references(() => movimientos.id, {
      onDelete: "set null",
    }),
    rendirAntesDe: date("rendir_antes_de").notNull(),
    observaciones: text("observaciones"),
    /** JSON [{producto, sku, lote, vencimiento, cantidad}] congelado al emitir. */
    lineas: text("lineas").notNull(),
    enviadoA: text("enviado_a"),
    enviadoEn: timestamp("enviado_en", { withTimezone: true }),
    creadoPor: uuid("creado_por").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [uniqueIndex("remitos_pv_numero").on(t.puntoVenta, t.numero)],
);

export const rendicionesConsignacion = pgTable("rendiciones_consignacion", {
  id: uuid("id").primaryKey().defaultRandom(),
  clienteId: uuid("cliente_id")
    .notNull()
    .references(() => clientes.id, { onDelete: "restrict" }),
  fecha: date("fecha").notNull(),
  usuarioId: uuid("usuario_id").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  /** "despues" | "efectivo" | "transferencia" */
  cobro: text("cobro").notNull(),
  /** "sistema" | "externa" | "sin_comprobante" (sin ventas: null) */
  comprobante: text("comprobante"),
  nuevoPlazo: date("nuevo_plazo"),
  ventaMovimientoId: uuid("venta_movimiento_id").references(
    () => movimientos.id,
    { onDelete: "set null" },
  ),
  devolucionMovimientoId: uuid("devolucion_movimiento_id").references(
    () => movimientos.id,
    { onDelete: "set null" },
  ),
  reciboId: uuid("recibo_id").references(
    (): AnyPgColumn => documentosTesoreria.id,
    { onDelete: "set null" },
  ),
  unidadesVendidas: integer("unidades_vendidas").notNull().default(0),
  unidadesDevueltas: integer("unidades_devueltas").notNull().default(0),
  noAptas: integer("no_aptas").notNull().default(0),
  importeTotal: money("importe_total"),
  /** JSON [{consignacionId, producto, lote, pendienteAntes, vendido, devuelto, apto, precioNeto}] */
  lineas: text("lineas").notNull(),
  ...timestamps,
});

export const configuracionConsignacion = pgTable("configuracion_consignacion", {
  id: integer("id").primaryKey().default(1),
  plazoDias: integer("plazo_dias").notNull().default(30),
  avisoDias: integer("aviso_dias").notNull().default(7),
  remitoTipo: text("remito_tipo").notNull().default("X"),
  remitoLeyenda: text("remito_leyenda")
    .notNull()
    .default(
      "Mercadería entregada en consignación. No constituye venta. Sujeta a rendición antes del {fecha}.",
    ),
});

export const movimientoItemLotes = pgTable("movimiento_item_lotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemId: uuid("item_id")
    .notNull()
    .references(() => movimientoItems.id, { onDelete: "cascade" }),
  loteId: uuid("lote_id")
    .notNull()
    .references(() => lotes.id, { onDelete: "restrict" }),
  cantidad: integer("cantidad").notNull(),
});

/* ── Costos fijos (mensuales, versionados con vigencia) ────── */

export const costosFijos = pgTable("costos_fijos", {
  id: uuid("id").primaryKey().defaultRandom(),
  rubroId: uuid("rubro_id").references(() => rubros.id),
  concepto: text("concepto").notNull(),
  categoria: categoriaCostoFijo("categoria").notNull().default("otros"),
  montoMensual: money("monto_mensual"),
  vigenteDesde: date("vigente_desde").notNull().defaultNow(),
  vigenteHasta: date("vigente_hasta"), // null = vigente
  notas: text("notas"),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

/* ── Lista de precios (retail / mayorista, versionada) ─────── */

export const preciosVenta = pgTable("precios_venta", {
  id: uuid("id").primaryKey().defaultRandom(),
  productoId: uuid("producto_id")
    .notNull()
    .references(() => productos.id, { onDelete: "cascade" }),
  tipoLista: tipoListaPrecio("tipo_lista").notNull().default("retail"),
  /** Precio de venta por unidad, SIN IVA. El "con IVA" es neto × 1,21 (display). */
  precioNeto: money("precio_neto"),
  vigenteDesde: date("vigente_desde").notNull().defaultNow(),
  vigenteHasta: date("vigente_hasta"), // null = vigente
  ...timestamps,
});

/* ── Cuenta corriente (clientes y proveedores) ─────────────── */

/**
 * Ledger por tercero (`entidad_tipo` + `entidad_id`, sin FK física — puede
 * apuntar a `clientes.id` o `proveedores.id`). Convención (D-14 extendida):
 * cliente → saldo = Σdebe − Σhaber (positivo = nos debe); proveedor →
 * saldo = Σhaber − Σdebe (positivo = les debemos).
 */
export const ccMovimientos = pgTable("cc_movimientos", {
  id: uuid("id").primaryKey().defaultRandom(),
  entidadTipo: entidadCc("entidad_tipo").notNull(),
  entidadId: uuid("entidad_id").notNull(),
  fecha: date("fecha").notNull().defaultNow(),
  concepto: text("concepto").notNull(),
  debe: money("debe"),
  haber: money("haber"),
  origen: origenCc("origen").notNull().default("ajuste"),
  medioPago: medioPago("medio_pago"),
  movimientoId: uuid("movimiento_id").references(() => movimientos.id, {
    onDelete: "set null",
  }),
  compraId: uuid("compra_id").references(() => comprasInsumo.id, {
    onDelete: "set null",
  }),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

/* ── Finanzas / contabilidad de partida doble ──────────────── */

export const planCuentas = pgTable("plan_cuentas", {
  id: uuid("id").primaryKey().defaultRandom(),
  codigo: text("codigo").notNull().unique(),
  nombre: text("nombre").notNull(),
  rubro: text("rubro").notNull(),
  tipo: tipoCuenta("tipo").notNull(),
  activo: boolean("activo").notNull().default(true),
  ...timestamps,
});

/**
 * Asiento contable. `origen`: "movimiento" | "produccion" | "compra" |
 * "cobro" | "pago" | "baja" | "manual". Los automáticos guardan el FK a su
 * hecho generador para poder revertirse (borrado en cascada).
 */
export const asientos = pgTable("asientos", {
  id: uuid("id").primaryKey().defaultRandom(),
  fecha: date("fecha").notNull().defaultNow(),
  descripcion: text("descripcion").notNull(),
  periodoDevengado: text("periodo_devengado"),
  reversionDeId: uuid("reversion_de_id").references(
    (): AnyPgColumn => asientos.id,
  ),
  origen: text("origen").notNull().default("manual"),
  estado: text("estado").notNull().default("confirmado"),
  movimientoId: uuid("movimiento_id").references(() => movimientos.id, {
    onDelete: "cascade",
  }),
  compraId: uuid("compra_id").references(() => comprasInsumo.id, {
    onDelete: "cascade",
  }),
  ordenId: uuid("orden_id").references(() => ordenesProduccion.id, {
    onDelete: "cascade",
  }),
  ccMovimientoId: uuid("cc_movimiento_id").references(() => ccMovimientos.id, {
    onDelete: "cascade",
  }),
  bajaId: uuid("baja_id").references(() => bajasInsumo.id, {
    onDelete: "cascade",
  }),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const asientoLineas = pgTable("asiento_lineas", {
  id: uuid("id").primaryKey().defaultRandom(),
  asientoId: uuid("asiento_id")
    .notNull()
    .references(() => asientos.id, { onDelete: "cascade" }),
  cuentaId: uuid("cuenta_id")
    .notNull()
    .references(() => planCuentas.id, { onDelete: "restrict" }),
  debe: money("debe"),
  haber: money("haber"),
  concepto: text("concepto"),
  ...timestamps,
});

/* ── Integraciones externas (Tiendanube, AFIP/ARCA) ────────── */

export const integraciones = pgTable("integraciones", {
  id: uuid("id").primaryKey().defaultRandom(),
  proveedor: text("proveedor").notNull().unique(), // "tiendanube" | "afip"
  storeId: text("store_id"),
  accessToken: text("access_token"),
  scope: text("scope"),
  /** "desconectado" | "conectado" | "error" */
  estado: text("estado").notNull().default("desconectado"),
  ultimoSync: timestamp("ultimo_sync", { withTimezone: true }),
  /** JSON: contadores, últimos errores, líneas sin mapear (TN); ticket
   * WSAA cacheado -- token/sign/expiracion -- (AFIP). */
  datos: text("datos"),
  ...timestamps,
});

/**
 * Cada pedido de Tienda Nube que llegó (webhook o control diario) y qué se hizo
 * con él. Nunca se descarta en silencio: lo que no se pudo cargar queda acá con
 * su motivo, visible en /tiendanube y en Inicio.
 */
export const pedidosTiendanube = pgTable("pedidos_tiendanube", {
  pedidoJson: text("pedido_json"),
  id: uuid("id").primaryKey().defaultRandom(),
  /** id interno de Tienda Nube (el del webhook). */
  orderId: text("order_id").notNull().unique(),
  /** N.º de pedido que ve la tienda (#158). */
  numero: integer("numero"),
  fechaPedido: date("fecha_pedido"),
  comprador: text("comprador"),
  total: money("total"),
  /** payment_status de Tienda Nube: pending | authorized | paid | voided | refunded… */
  estadoPago: text("estado_pago"),
  /** status de Tienda Nube: open | closed | cancelled. */
  estadoTienda: text("estado_tienda"),
  /** "cargado" | "cargado_con_aviso" | "sin_cargar" | "cancelado" | "error" */
  resultado: text("resultado").notNull(),
  /** JSON: string[] con los avisos (líneas sin mapear, pago pendiente, cancelado…). */
  avisos: text("avisos").notNull().default("[]"),
  error: text("error"),
  movimientoId: uuid("movimiento_id").references(() => movimientos.id, {
    onDelete: "set null",
  }),
  /** "webhook:order/created" | "control_diario" | "manual"… */
  ultimoOrigen: text("ultimo_origen"),
  intentos: integer("intentos").notNull().default(1),
  /** Alguien lo miró y lo dio por resuelto: sale de los avisos de Inicio. */
  revisadoPor: uuid("revisado_por").references(() => perfiles.id),
  revisadoEn: timestamp("revisado_en", { withTimezone: true }),
  ...timestamps,
});

/**
 * Comprobantes AFIP/ARCA (WSFEv1): facturas y notas de crédito. Un
 * movimiento puede tener como mucho UNA factura original (A o B) — se
 * valida en la app, no acá, porque también puede tener varias notas de
 * crédito (NCA/NCB) apuntando al mismo movimiento. El CAE es lo que ARCA
 * autorizó; no se puede "deshacer", se corrige con una NC (adenda v1.3 §3).
 */
export const facturas = pgTable(
  "facturas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    movimientoId: uuid("movimiento_id").references(() => movimientos.id, {
      onDelete: "restrict",
    }),
    clienteId: uuid("cliente_id").references(() => clientes.id),
    clienteSnapshot: text("cliente_snapshot"),
    itemsJson: text("items_json"),
    ingresosJson: text("ingresos_json"),
    observaciones: text("observaciones"),
    asientoId: uuid("asiento_id").references(() => asientos.id),
    cobrado: money("cobrado"),
    vence: date("vence"),
    estadoCobro: text("estado_cobro").notNull().default("pendiente"),
    solicitudId: text("solicitud_id").unique(),
    estadoEmision: text("estado_emision").notNull().default("autorizada"),
    puntoVenta: integer("punto_venta").notNull(),
    /** "A" | "B" | "C" (solo externas) | "NCA" | "NCB". */
    tipoComprobante: text("tipo_comprobante").notNull(),
    /** Código AFIP: 1=Factura A, 6=Factura B, 3=NC A, 8=NC B. */
    codigoComprobante: integer("codigo_comprobante").notNull(),
    numero: integer("numero").notNull(),
    /** Nulo solo en "externa" (venta facturada fuera del sistema, adenda §9.9). */
    cae: text("cae"),
    caeVencimiento: date("cae_vencimiento"),
    /** Tipo/número de doc del receptor: 80 = CUIT, 96 = DNI, 99 = sin identificar. */
    docTipo: integer("doc_tipo").notNull(),
    docNro: text("doc_nro").notNull(),
    importeNeto: money("importe_neto"),
    importeIva: money("importe_iva"),
    importeTotal: money("importe_total"),
    /** Si es una NC: la factura (u otra NC) que corrige. */
    comprobanteAsociadoId: uuid("comprobante_asociado_id").references(
      (): AnyPgColumn => facturas.id,
      { onDelete: "set null" },
    ),
    /** "sistema" (emitida acá) | "externa" (emitida en ARCA por fuera, adenda v1.5 §3.3). */
    origen: text("origen").notNull().default("sistema"),
    motivo: text("motivo"),
    emitidoPor: uuid("emitido_por").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    enviada: boolean("enviada").notNull().default(false),
    enviadaEn: timestamp("enviada_en", { withTimezone: true }),
    /** Mail al que se mandó de verdad (puede diferir del maestro en TN). */
    enviadoA: text("enviado_a"),
    /** Motivo si el envío falló (sin email, error del proveedor, etc.). */
    envioError: text("envio_error"),
    /** Externa (adenda v1.5 §3.3): fecha de emisión en ARCA y PDF opcional
     * (bucket privado "facturas-externas"). */
    fechaEmision: date("fecha_emision"),
    pdfPath: text("pdf_path"),
    /** Condición de venta informada (RG 1415), del medio de pago al emitir (adenda v1.7 §4). */
    condicionVenta: text("condicion_venta"),
    ...timestamps,
  },
  (t) => [
    // D-35: tipo + punto de venta + número no se repite.
    uniqueIndex("facturas_comprobante_unico").on(
      t.tipoComprobante,
      t.puntoVenta,
      t.numero,
    ),
  ],
);

/* ── Auditoría ─────────────────────────────────────────────── */

export const auditoria = pgTable("auditoria", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorId: uuid("actor_id").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  accion: text("accion").notNull(),
  entidad: text("entidad").notNull(),
  entidadId: uuid("entidad_id"),
  datos: text("datos"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* ── Relaciones ────────────────────────────────────────────── */

export const productosRelations = relations(productos, ({ one, many }) => ({
  rubro: one(rubros, {
    fields: [productos.rubroId],
    references: [rubros.id],
  }),
  proveedorHabitual: one(proveedores, {
    fields: [productos.proveedorHabitualId],
    references: [proveedores.id],
  }),
  recetas: many(recetas),
  stockLotes: many(stockLotes),
  preciosVenta: many(preciosVenta),
}));

export const preciosVentaRelations = relations(preciosVenta, ({ one }) => ({
  producto: one(productos, {
    fields: [preciosVenta.productoId],
    references: [productos.id],
  }),
}));

export const preciosFabricacionRelations = relations(
  preciosFabricacion,
  ({ one }) => ({
    producto: one(productos, {
      fields: [preciosFabricacion.productoId],
      references: [productos.id],
    }),
  }),
);

export const ccMovimientosRelations = relations(ccMovimientos, ({ one }) => ({
  movimiento: one(movimientos, {
    fields: [ccMovimientos.movimientoId],
    references: [movimientos.id],
  }),
  compra: one(comprasInsumo, {
    fields: [ccMovimientos.compraId],
    references: [comprasInsumo.id],
  }),
}));

export const recetasRelations = relations(recetas, ({ one, many }) => ({
  producto: one(productos, {
    fields: [recetas.productoId],
    references: [productos.id],
  }),
  lineas: many(recetaLineas),
}));

export const recetaLineasRelations = relations(recetaLineas, ({ one }) => ({
  receta: one(recetas, {
    fields: [recetaLineas.recetaId],
    references: [recetas.id],
  }),
  insumo: one(productos, {
    fields: [recetaLineas.insumoId],
    references: [productos.id],
  }),
}));

export const lotesRelations = relations(lotes, ({ one, many }) => ({
  producto: one(productos, {
    fields: [lotes.productoId],
    references: [productos.id],
  }),
  stockLotes: many(stockLotes),
}));

export const comprasInsumoRelations = relations(
  comprasInsumo,
  ({ one, many }) => ({
    proveedor: one(proveedores, {
      fields: [comprasInsumo.proveedorId],
      references: [proveedores.id],
    }),
    lote: one(lotes, {
      fields: [comprasInsumo.loteId],
      references: [lotes.id],
    }),
    lineas: many(compraInsumoLineas),
  }),
);

export const compraInsumoLineasRelations = relations(
  compraInsumoLineas,
  ({ one }) => ({
    compra: one(comprasInsumo, {
      fields: [compraInsumoLineas.compraId],
      references: [comprasInsumo.id],
    }),
    insumo: one(productos, {
      fields: [compraInsumoLineas.insumoId],
      references: [productos.id],
    }),
  }),
);

export const bajasInsumoRelations = relations(bajasInsumo, ({ one }) => ({
  insumo: one(productos, {
    fields: [bajasInsumo.insumoId],
    references: [productos.id],
  }),
  lote: one(lotes, { fields: [bajasInsumo.loteId], references: [lotes.id] }),
  orden: one(ordenesProduccion, {
    fields: [bajasInsumo.ordenId],
    references: [ordenesProduccion.id],
  }),
}));

export const ordenesProduccionRelations = relations(
  ordenesProduccion,
  ({ one, many }) => ({
    producto: one(productos, {
      fields: [ordenesProduccion.productoId],
      references: [productos.id],
    }),
    lote: one(lotes, {
      fields: [ordenesProduccion.loteId],
      references: [lotes.id],
    }),
    receta: one(recetas, {
      fields: [ordenesProduccion.recetaId],
      references: [recetas.id],
    }),
    movimientoEntrada: one(movimientos, {
      fields: [ordenesProduccion.movimientoEntradaId],
      references: [movimientos.id],
    }),
    lineas: many(ordenLineas),
  }),
);

export const ordenLineasRelations = relations(ordenLineas, ({ one }) => ({
  orden: one(ordenesProduccion, {
    fields: [ordenLineas.ordenId],
    references: [ordenesProduccion.id],
  }),
  insumo: one(productos, {
    fields: [ordenLineas.insumoId],
    references: [productos.id],
  }),
}));

export const stockLotesRelations = relations(stockLotes, ({ one }) => ({
  producto: one(productos, {
    fields: [stockLotes.productoId],
    references: [productos.id],
  }),
  lote: one(lotes, {
    fields: [stockLotes.loteId],
    references: [lotes.id],
  }),
}));

export const movimientosRelations = relations(movimientos, ({ one, many }) => ({
  cliente: one(clientes, {
    fields: [movimientos.clienteId],
    references: [clientes.id],
  }),
  creador: one(perfiles, {
    fields: [movimientos.creadoPor],
    references: [perfiles.id],
  }),
  items: many(movimientoItems),
}));

export const movimientoItemsRelations = relations(
  movimientoItems,
  ({ one, many }) => ({
    movimiento: one(movimientos, {
      fields: [movimientoItems.movimientoId],
      references: [movimientos.id],
    }),
    producto: one(productos, {
      fields: [movimientoItems.productoId],
      references: [productos.id],
    }),
    consignacion: one(consignaciones, {
      fields: [movimientoItems.consignacionId],
      references: [consignaciones.id],
    }),
    lotes: many(movimientoItemLotes),
  }),
);

export const movimientoItemLotesRelations = relations(
  movimientoItemLotes,
  ({ one }) => ({
    item: one(movimientoItems, {
      fields: [movimientoItemLotes.itemId],
      references: [movimientoItems.id],
    }),
    lote: one(lotes, {
      fields: [movimientoItemLotes.loteId],
      references: [lotes.id],
    }),
  }),
);

export const consignacionesRelations = relations(consignaciones, ({ one }) => ({
  cliente: one(clientes, {
    fields: [consignaciones.clienteId],
    references: [clientes.id],
  }),
  producto: one(productos, {
    fields: [consignaciones.productoId],
    references: [productos.id],
  }),
  lote: one(lotes, {
    fields: [consignaciones.loteId],
    references: [lotes.id],
  }),
  movimientoOrigen: one(movimientos, {
    fields: [consignaciones.movimientoOrigenId],
    references: [movimientos.id],
  }),
}));

export const asientosRelations = relations(asientos, ({ one, many }) => ({
  creador: one(perfiles, {
    fields: [asientos.creadoPor],
    references: [perfiles.id],
  }),
  movimiento: one(movimientos, {
    fields: [asientos.movimientoId],
    references: [movimientos.id],
  }),
  compra: one(comprasInsumo, {
    fields: [asientos.compraId],
    references: [comprasInsumo.id],
  }),
  orden: one(ordenesProduccion, {
    fields: [asientos.ordenId],
    references: [ordenesProduccion.id],
  }),
  ccMovimiento: one(ccMovimientos, {
    fields: [asientos.ccMovimientoId],
    references: [ccMovimientos.id],
  }),
  lineas: many(asientoLineas),
}));

export const asientoLineasRelations = relations(asientoLineas, ({ one }) => ({
  asiento: one(asientos, {
    fields: [asientoLineas.asientoId],
    references: [asientos.id],
  }),
  cuenta: one(planCuentas, {
    fields: [asientoLineas.cuentaId],
    references: [planCuentas.id],
  }),
}));

/* ── Reportes y sugerencias (adenda v1.6) ──────────────────────
 * Backlog del sistema: bugs, mejoras, sugerencias, consultas y adendas.
 * Port del módulo de Ohlimpia (tabla `sugerencias` + `sugerencia_adjuntos`)
 * con prioridad, estado en cinco pasos e hilo de comentarios. Tipo, módulo,
 * prioridad y estado son text validado por Zod (features/sugerencias/schema)
 * para poder sumar valores sin migrar un enum.
 * ───────────────────────────────────────────────────────────── */

export const sugerencias = pgTable("sugerencias", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Número corto para nombrarlo ("#12"). */
  numero: integer("numero").generatedAlwaysAsIdentity().notNull().unique(),
  /** bug | mejora | sugerencia | consulta */
  tipo: text("tipo").notNull(),
  modulo: text("modulo").notNull(),
  /** urgente | normal | cuando_se_pueda */
  prioridad: text("prioridad").notNull().default("normal"),
  titulo: text("titulo").notNull(),
  descripcion: text("descripcion").notNull().default(""),
  /** nuevo | en_analisis | en_curso | resuelto | descartado */
  estado: text("estado").notNull().default("nuevo"),
  creadoPor: uuid("creado_por").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  resueltoEn: timestamp("resuelto_en", { withTimezone: true }),
  /** "Qué cambió", el comentario que acompañó el pase a Resuelto. */
  resueltoNota: text("resuelto_nota"),
  /** Último comentario / cambio / adjunto: alimenta la campanita. */
  ultimaActividadEn: timestamp("ultima_actividad_en", { withTimezone: true })
    .notNull()
    .defaultNow(),
  ultimaActividadPor: uuid("ultima_actividad_por").references(
    () => perfiles.id,
    { onDelete: "set null" },
  ),
  ...timestamps,
});

/** Hilo del reporte. Si acompaña un cambio de estado o prioridad, guarda el
 * antes/después: es el historial de estados. */
export const sugerenciaComentarios = pgTable(
  "sugerencia_comentarios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sugerenciaId: uuid("sugerencia_id")
      .notNull()
      .references(() => sugerencias.id, { onDelete: "cascade" }),
    usuarioId: uuid("usuario_id").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    texto: text("texto").notNull(),
    estadoAnterior: text("estado_anterior"),
    estadoNuevo: text("estado_nuevo"),
    prioridadAnterior: text("prioridad_anterior"),
    prioridadNueva: text("prioridad_nueva"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("sugerencia_comentarios_sugerencia_idx").on(
      t.sugerenciaId,
      t.createdAt,
    ),
  ],
);

/** Archivos en el bucket privado `sugerencias`, bajo `{sugerenciaId}/…`. */
export const sugerenciaArchivos = pgTable(
  "sugerencia_archivos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sugerenciaId: uuid("sugerencia_id")
      .notNull()
      .references(() => sugerencias.id, { onDelete: "cascade" }),
    nombre: text("nombre").notNull(),
    /** Path dentro del bucket (no una URL: se firma al descargar). */
    path: text("path").notNull().unique(),
    tipoMime: text("tipo_mime"),
    tamano: integer("tamano").notNull(),
    subidoPor: uuid("subido_por").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("sugerencia_archivos_sugerencia_idx").on(t.sugerenciaId)],
);

/** Última vez que cada usuario abrió cada reporte (campanita). */
export const sugerenciaLecturas = pgTable(
  "sugerencia_lecturas",
  {
    sugerenciaId: uuid("sugerencia_id")
      .notNull()
      .references(() => sugerencias.id, { onDelete: "cascade" }),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => perfiles.id, { onDelete: "cascade" }),
    vistoEn: timestamp("visto_en", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sugerenciaId, t.usuarioId] })],
);
/* Adendas v1.9 / v1.10: documentos inmutables y conciliación continua. */
export const cuentasTesoreria = pgTable("cuentas_tesoreria", {
  id: uuid("id").primaryKey().defaultRandom(),
  nombre: text("nombre").notNull(),
  tipo: text("tipo").notNull(),
  cuentaContableId: uuid("cuenta_contable_id")
    .notNull()
    .references(() => planCuentas.id),
  activa: boolean("activa").notNull().default(true),
  ...timestamps,
});
export const comprobantesProveedor = pgTable(
  "comprobantes_proveedor",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    proveedorId: uuid("proveedor_id")
      .notNull()
      .references(() => proveedores.id),
    rubroId: uuid("rubro_id")
      .notNull()
      .references(() => rubros.id),
    tipo: text("tipo").notNull(),
    numero: text("numero").notNull(),
    fechaEmision: date("fecha_emision").notNull(),
    vencimiento: date("vencimiento").notNull(),
    periodoDevengado: text("periodo_devengado").notNull(),
    neto: money("neto"),
    alicuotaIva: numeric("alicuota_iva", { precision: 5, scale: 2 })
      .notNull()
      .default("0"),
    iva: money("iva"),
    total: money("total"),
    pagado: money("pagado"),
    estadoPago: text("estado_pago").notNull().default("pendiente"),
    sinRespaldoFiscal: boolean("sin_respaldo_fiscal").notNull().default(false),
    pdfPath: text("pdf_path"),
    origen: text("origen").notNull().default("manual"),
    origenId: uuid("origen_id"),
    asientoId: uuid("asiento_id").references(() => asientos.id),
    estado: text("estado").notNull().default("confirmado"),
    anuladoMotivo: text("anulado_motivo"),
    anuladoEn: timestamp("anulado_en", { withTimezone: true }),
    creadoPor: uuid("creado_por").references(() => perfiles.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("comprobante_prov_unico").on(t.proveedorId, t.tipo, t.numero),
    index("comprobante_prov_pendiente").on(t.proveedorId, t.vencimiento),
  ],
);
/** Recibo y OP comparten el circuito; tipo determina tercero y sentido. */
export const documentosTesoreria = pgTable(
  "documentos_tesoreria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    numero: integer("numero").notNull(),
    tipo: text("tipo").notNull(),
    terceroId: uuid("tercero_id"),
    fecha: date("fecha").notNull(),
    descripcion: text("descripcion").notNull(),
    total: money("total"),
    imputado: money("imputado"),
    aCuenta: money("a_cuenta"),
    diferenciaTipo: text("diferencia_tipo"),
    creditoUsado: money("credito_usado"),
    estado: text("estado").notNull().default("confirmado"),
    asientoId: uuid("asiento_id").references(() => asientos.id),
    asientoReversionId: uuid("asiento_reversion_id").references(
      () => asientos.id,
    ),
    anuladoPor: uuid("anulado_por").references(() => perfiles.id),
    anuladoEn: timestamp("anulado_en", { withTimezone: true }),
    anuladoMotivo: text("anulado_motivo"),
    enviadoEn: timestamp("enviado_en", { withTimezone: true }),
    envioError: text("envio_error"),
    creadoPor: uuid("creado_por").references(() => perfiles.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("documento_tesoreria_numero").on(t.tipo, t.numero)],
);
export const tesoreriaImputaciones = pgTable("tesoreria_imputaciones", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentoId: uuid("documento_id")
    .notNull()
    .references(() => documentosTesoreria.id),
  facturaId: uuid("factura_id").references(() => facturas.id),
  movimientoId: uuid("movimiento_id").references(() => movimientos.id),
  comprobanteProveedorId: uuid("comprobante_proveedor_id").references(
    () => comprobantesProveedor.id,
  ),
  importe: money("importe"),
});
export const movimientosTesoreria = pgTable(
  "movimientos_tesoreria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cuentaId: uuid("cuenta_id")
      .notNull()
      .references(() => cuentasTesoreria.id),
    documentoId: uuid("documento_id")
      .notNull()
      .references(() => documentosTesoreria.id),
    fecha: date("fecha").notNull(),
    importe: money("importe"),
    descripcion: text("descripcion").notNull(),
    referencia: text("referencia"),
    extractoLineaId: uuid("extracto_linea_id"),
    excluido: boolean("excluido").notNull().default(false),
    reglaId: uuid("regla_id"),
    ...timestamps,
  },
  (t) => [index("tesoreria_cuenta_fecha").on(t.cuentaId, t.fecha)],
);
export const extractoLineas = pgTable("extracto_lineas", {
  id: uuid("id").primaryKey().defaultRandom(),
  cuentaId: uuid("cuenta_id")
    .notNull()
    .references(() => cuentasTesoreria.id),
  fecha: date("fecha").notNull(),
  fechaValor: date("fecha_valor"),
  codigo: text("codigo"),
  descripcion: text("descripcion").notNull(),
  detalle: text("detalle"),
  documento: text("documento"),
  oficina: text("oficina"),
  cuit: text("cuit"),
  importe: money("importe"),
  saldo: numeric("saldo", { precision: 14, scale: 2 }),
  huella: text("huella").notNull().unique(),
  crudo: text("crudo").notNull(),
  movimientoId: uuid("movimiento_id").references(() => movimientosTesoreria.id),
  ...timestamps,
});
export const puntosControl = pgTable("puntos_control", {
  id: uuid("id").primaryKey().defaultRandom(),
  cuentaId: uuid("cuenta_id")
    .notNull()
    .references(() => cuentasTesoreria.id),
  fecha: date("fecha").notNull(),
  saldo: money("saldo"),
  estado: text("estado").notNull().default("cerrado"),
  creadoPor: uuid("creado_por").references(() => perfiles.id),
  ...timestamps,
});
export const reglasConciliacion = pgTable("reglas_conciliacion", {
  id: uuid("id").primaryKey().defaultRandom(),
  cuentaId: uuid("cuenta_id").references(() => cuentasTesoreria.id),
  codigo: text("codigo"),
  patron: text("patron"),
  cuentaContableId: uuid("cuenta_contable_id")
    .notNull()
    .references(() => planCuentas.id),
  automatica: boolean("automatica").notNull().default(false),
  tope: money("tope"),
  activa: boolean("activa").notNull().default(true),
  usos: integer("usos").notNull().default(0),
  ultimaVez: timestamp("ultima_vez", { withTimezone: true }),
  ...timestamps,
});
export const borradoresFactura = pgTable("borradores_factura", {
  id: uuid("id").primaryKey().defaultRandom(),
  datos: text("datos").notNull(),
  creadoPor: uuid("creado_por").references(() => perfiles.id),
  ...timestamps,
});

/* ── Seguimiento comercial (adenda v1.13) ──────────────────── */

/** Cinco colores fijos con nombre libre (D-101). Nunca rojo ni ámbar. */
export const etiquetasSeguimiento = pgTable("etiquetas_seguimiento", {
  id: integer("id").primaryKey(),
  color: text("color").notNull(),
  nombre: text("nombre").notNull(),
  orden: integer("orden").notNull(),
});

export const configuracionSeguimiento = pgTable("configuracion_seguimiento", {
  id: integer("id").primaryKey().default(1),
  diasFrio: integer("dias_frio").notNull().default(30),
  ...timestamps,
});

export const prospectos = pgTable(
  "prospectos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nombre: text("nombre").notNull(),
    tipo: tipoCliente("tipo").notNull().default("pet_shop"),
    contacto: text("contacto"),
    telefono: text("telefono"),
    mail: text("mail"),
    instagram: text("instagram"),
    direccion: text("direccion"),
    provincia: text("provincia"),
    localidad: text("localidad"),
    /** Cómo nos conoció. */
    canal: text("canal"),
    responsableId: uuid("responsable_id").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    notas: text("notas"),
    /** PROSPECTO | CONTACTADO | MUESTRA | PRESENTACION | PRIMERA_COMPRA | PERDIDO */
    etapa: text("etapa").notNull().default("PROSPECTO"),
    /** Hasta dos ids de etiquetas_seguimiento. */
    etiquetas: integer("etiquetas")
      .array()
      .notNull()
      .default(sql`{}::integer[]`),
    perdidoMotivo: text("perdido_motivo"),
    perdidoEn: date("perdido_en"),
    fechaAlta: date("fecha_alta").notNull(),
    fechaPrimeraCompra: date("fecha_primera_compra"),
    /** 1:1 al convertir (D-97): el prospecto ES esa ficha de Clientes. */
    clienteId: uuid("cliente_id").references(() => clientes.id, {
      onDelete: "set null",
    }),
    creadoPor: uuid("creado_por").references(() => perfiles.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [uniqueIndex("prospectos_cliente_unico").on(t.clienteId)],
);

export const prospectoAcciones = pgTable("prospecto_acciones", {
  id: uuid("id").primaryKey().defaultRandom(),
  prospectoId: uuid("prospecto_id")
    .notNull()
    .references(() => prospectos.id, { onDelete: "cascade" }),
  /** VISITA | LLAMADA | MENSAJE | MUESTRA | PRESENTACION | SEGUIMIENTO | CAMBIO_ETAPA */
  tipo: text("tipo").notNull(),
  fecha: date("fecha").notNull(),
  nota: text("nota"),
  usuarioId: uuid("usuario_id").references(() => perfiles.id, {
    onDelete: "set null",
  }),
  hecha: boolean("hecha").notNull().default(false),
  hechaEn: timestamp("hecha_en", { withTimezone: true }),
  etapaDesde: text("etapa_desde"),
  etapaHasta: text("etapa_hasta"),
  ...timestamps,
});

/* ── Adenda v1.14: Inicio ─────────────────────────────────────── */

/**
 * Tilde "visto" de una línea de "Para hacer hoy" (D-107): la oculta para ese
 * usuario sin resolverla. Vale solo el día `fecha` y mientras la `firma`
 * (el estado de la línea) no cambie; si no, la línea vuelve.
 */
export const inicioVistos = pgTable(
  "inicio_vistos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => perfiles.id, { onDelete: "cascade" }),
    tipoLinea: text("tipo_linea").notNull(),
    clave: text("clave").notNull(),
    firma: text("firma").notNull(),
    fecha: date("fecha").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("inicio_vistos_unico").on(t.usuarioId, t.tipoLinea, t.clave),
  ],
);
