CREATE TYPE "public"."categoria_costo_fijo" AS ENUM('alquiler', 'sueldos', 'servicios', 'impuestos', 'marketing', 'seguros', 'otros');--> statement-breakpoint
CREATE TYPE "public"."condicion_iva_cliente" AS ENUM('responsable_inscripto', 'monotributo', 'exento', 'consumidor_final');--> statement-breakpoint
CREATE TYPE "public"."entidad_cc" AS ENUM('cliente', 'proveedor');--> statement-breakpoint
CREATE TYPE "public"."estado_orden_produccion" AS ENUM('planificada', 'cerrada', 'anulada');--> statement-breakpoint
CREATE TYPE "public"."medio_pago" AS ENUM('efectivo', 'transferencia', 'mercado_pago', 'tienda_nube', 'credito');--> statement-breakpoint
CREATE TYPE "public"."motivo_baja_insumo" AS ENUM('vencido', 'secado', 'no_reutilizable', 'rotura', 'ajuste_inventario');--> statement-breakpoint
CREATE TYPE "public"."origen_cc" AS ENUM('venta_credito', 'compra_credito', 'cobro', 'pago', 'ajuste');--> statement-breakpoint
CREATE TYPE "public"."rol_usuario" AS ENUM('admin', 'ventas', 'lectura');--> statement-breakpoint
CREATE TYPE "public"."tipo_cliente" AS ENUM('particular', 'veterinaria', 'pet_shop', 'distribuidor', 'marca_aliada', 'prensa_influencer');--> statement-breakpoint
CREATE TYPE "public"."tipo_cuenta" AS ENUM('activo', 'pasivo', 'pn', 'rpos', 'rneg');--> statement-breakpoint
CREATE TYPE "public"."tipo_lista_precio" AS ENUM('retail', 'mayorista');--> statement-breakpoint
CREATE TYPE "public"."tipo_movimiento" AS ENUM('venta', 'venta_consignacion', 'consignacion', 'devolucion_consignacion', 'canje', 'presentacion', 'regalo', 'rotura', 'sorteo', 'tester', 'co_branding', 'influencer', 'prueba', 'ajuste', 'produccion');--> statement-breakpoint
CREATE TYPE "public"."unidad_insumo" AS ENUM('kg', 'u');--> statement-breakpoint
CREATE TABLE "asiento_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asiento_id" uuid NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"debe" numeric(14, 2) DEFAULT '0' NOT NULL,
	"haber" numeric(14, 2) DEFAULT '0' NOT NULL,
	"concepto" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asientos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fecha" date DEFAULT now() NOT NULL,
	"descripcion" text NOT NULL,
	"origen" text DEFAULT 'manual' NOT NULL,
	"estado" text DEFAULT 'confirmado' NOT NULL,
	"movimiento_id" uuid,
	"compra_id" uuid,
	"orden_id" uuid,
	"cc_movimiento_id" uuid,
	"baja_id" uuid,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auditoria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"accion" text NOT NULL,
	"entidad" text NOT NULL,
	"entidad_id" uuid,
	"datos" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bajas_insumo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fecha" date DEFAULT now() NOT NULL,
	"insumo_id" uuid NOT NULL,
	"cantidad" numeric(14, 4) DEFAULT '0' NOT NULL,
	"motivo" "motivo_baja_insumo" NOT NULL,
	"monto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"lote_id" uuid,
	"orden_id" uuid,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cc_movimientos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entidad_tipo" "entidad_cc" NOT NULL,
	"entidad_id" uuid NOT NULL,
	"fecha" date DEFAULT now() NOT NULL,
	"concepto" text NOT NULL,
	"debe" numeric(14, 2) DEFAULT '0' NOT NULL,
	"haber" numeric(14, 2) DEFAULT '0' NOT NULL,
	"origen" "origen_cc" DEFAULT 'ajuste' NOT NULL,
	"medio_pago" "medio_pago",
	"movimiento_id" uuid,
	"compra_id" uuid,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cliente_auditoria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"usuario_id" uuid,
	"campo" text NOT NULL,
	"valor_anterior" text,
	"valor_nuevo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clientes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"razon_social" text NOT NULL,
	"nombre_fantasia" text,
	"tipo" "tipo_cliente" DEFAULT 'particular' NOT NULL,
	"doc_tipo" text DEFAULT 'sin_doc' NOT NULL,
	"doc_numero" text,
	"condicion_iva" "condicion_iva_cliente" DEFAULT 'consumidor_final' NOT NULL,
	"dom_calle" text,
	"dom_localidad" text,
	"dom_provincia" text,
	"dom_cp" text,
	"contacto_nombre" text,
	"contacto_rol" text,
	"telefono" text,
	"mail_contacto" text,
	"mail_facturacion" text,
	"direccion_entrega" text,
	"condicion_pago" text DEFAULT 'contado' NOT NULL,
	"plazo_dias" integer,
	"canal" text,
	"socia_responsable" text,
	"notas" text,
	"padron_consultado_el" timestamp with time zone,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_por" uuid,
	"modificado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "compra_insumo_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"compra_id" uuid NOT NULL,
	"insumo_id" uuid NOT NULL,
	"cantidad" numeric(14, 4) DEFAULT '0' NOT NULL,
	"costo_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"costo_unitario" numeric(14, 2) DEFAULT '0' NOT NULL,
	"vencimiento" date
);
--> statement-breakpoint
CREATE TABLE "compras_insumo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fecha" date DEFAULT now() NOT NULL,
	"proveedor_id" uuid,
	"lote_id" uuid,
	"total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"medio_pago" "medio_pago" DEFAULT 'efectivo' NOT NULL,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consignaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fecha" date DEFAULT now() NOT NULL,
	"vence" date NOT NULL,
	"cliente_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"lote_id" uuid NOT NULL,
	"entregadas" integer NOT NULL,
	"vendidas" integer DEFAULT 0 NOT NULL,
	"devueltas" integer DEFAULT 0 NOT NULL,
	"movimiento_origen_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "costos_fijos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"concepto" text NOT NULL,
	"categoria" "categoria_costo_fijo" DEFAULT 'otros' NOT NULL,
	"monto_mensual" numeric(14, 2) DEFAULT '0' NOT NULL,
	"vigente_desde" date DEFAULT now() NOT NULL,
	"vigente_hasta" date,
	"notas" text,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facturas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"movimiento_id" uuid NOT NULL,
	"punto_venta" integer NOT NULL,
	"tipo_comprobante" text NOT NULL,
	"codigo_comprobante" integer NOT NULL,
	"numero" integer NOT NULL,
	"cae" text,
	"cae_vencimiento" date,
	"doc_tipo" integer NOT NULL,
	"doc_nro" text NOT NULL,
	"importe_neto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"importe_iva" numeric(14, 2) DEFAULT '0' NOT NULL,
	"importe_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"comprobante_asociado_id" uuid,
	"origen" text DEFAULT 'sistema' NOT NULL,
	"motivo" text,
	"emitido_por" uuid,
	"enviada" boolean DEFAULT false NOT NULL,
	"enviada_en" timestamp with time zone,
	"enviado_a" text,
	"envio_error" text,
	"fecha_emision" date,
	"pdf_path" text,
	"condicion_venta" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integraciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proveedor" text NOT NULL,
	"store_id" text,
	"access_token" text,
	"scope" text,
	"estado" text DEFAULT 'desconectado' NOT NULL,
	"ultimo_sync" timestamp with time zone,
	"datos" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integraciones_proveedor_unique" UNIQUE("proveedor")
);
--> statement-breakpoint
CREATE TABLE "lotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"fecha" date DEFAULT now() NOT NULL,
	"producto_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lotes_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE "minimo_compra_fabrica" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"monto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"vigente_desde" date DEFAULT now() NOT NULL,
	"vigente_hasta" date,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movimiento_item_lotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"lote_id" uuid NOT NULL,
	"cantidad" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movimiento_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"movimiento_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"cantidad" integer NOT NULL,
	"precio_neto" numeric(14, 2),
	"precio_bruto" numeric(14, 2),
	"precio_ancla" text DEFAULT 'neto' NOT NULL,
	"ingreso_neto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"costo" numeric(14, 2) DEFAULT '0' NOT NULL,
	"consignacion_id" uuid
);
--> statement-breakpoint
CREATE TABLE "movimientos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fecha" date DEFAULT now() NOT NULL,
	"tipo" "tipo_movimiento" NOT NULL,
	"cliente_id" uuid,
	"medio_pago" "medio_pago",
	"origen" text DEFAULT 'manual' NOT NULL,
	"origen_externo" text,
	"observaciones" text,
	"estado" text DEFAULT 'vigente' NOT NULL,
	"cliente_snapshot" text,
	"estado_facturacion" text,
	"facturacion_por" uuid,
	"facturacion_en" timestamp with time zone,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "movimientos_origen_externo_unique" UNIQUE("origen_externo")
);
--> statement-breakpoint
CREATE TABLE "orden_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"orden_id" uuid NOT NULL,
	"insumo_id" uuid NOT NULL,
	"cantidad_estandar" numeric(14, 4) DEFAULT '0' NOT NULL,
	"consumo_teorico" numeric(14, 4) DEFAULT '0' NOT NULL,
	"consumo_real" numeric(14, 4),
	"ppp_al_cierre" numeric(14, 2),
	"desvio_fisico" numeric(14, 4) DEFAULT '0' NOT NULL,
	"desvio_monto" numeric(14, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ordenes_produccion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"producto_id" uuid NOT NULL,
	"lote_id" uuid NOT NULL,
	"receta_id" uuid NOT NULL,
	"estado" "estado_orden_produccion" DEFAULT 'planificada' NOT NULL,
	"fecha_prevista" date DEFAULT now() NOT NULL,
	"fecha_cierre" date,
	"unidades_planificadas" integer NOT NULL,
	"unidades_obtenidas" integer,
	"precio_fabricacion_unitario" numeric(14, 2) DEFAULT '0' NOT NULL,
	"minimo_compra_aplicado" numeric(14, 2) DEFAULT '0' NOT NULL,
	"minimo_compra_id" uuid,
	"fabricacion_cotizada" numeric(14, 2) DEFAULT '0' NOT NULL,
	"fabricacion_cobrada" numeric(14, 2),
	"costo_mp" numeric(14, 2),
	"costo_total" numeric(14, 2),
	"costo_unitario" numeric(14, 2),
	"desvio_mp" numeric(14, 2) DEFAULT '0' NOT NULL,
	"desvio_fabricacion" numeric(14, 2) DEFAULT '0' NOT NULL,
	"movimiento_entrada_id" uuid,
	"notas" text,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "perfiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"rol" "rol_usuario" DEFAULT 'lectura' NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plan_cuentas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"rubro" text NOT NULL,
	"tipo" "tipo_cuenta" NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_cuentas_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE "precios_fabricacion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"producto_id" uuid NOT NULL,
	"precio_unitario" numeric(14, 2) DEFAULT '0' NOT NULL,
	"vigente_desde" date DEFAULT now() NOT NULL,
	"vigente_hasta" date,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "precios_venta" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"producto_id" uuid NOT NULL,
	"tipo_lista" "tipo_lista_precio" DEFAULT 'retail' NOT NULL,
	"precio_neto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"vigente_desde" date DEFAULT now() NOT NULL,
	"vigente_hasta" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "productos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" text NOT NULL,
	"nombre" text NOT NULL,
	"rubro_id" uuid,
	"presentacion" text,
	"stock_minimo" integer DEFAULT 0 NOT NULL,
	"online" boolean DEFAULT false NOT NULL,
	"es_insumo" boolean DEFAULT false NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"ppp" numeric(14, 2) DEFAULT '0' NOT NULL,
	"foto_path" text,
	"reutilizable" boolean DEFAULT false NOT NULL,
	"vence" boolean DEFAULT false NOT NULL,
	"unidad" "unidad_insumo",
	"tiendanube_product_id" text,
	"tiendanube_variant_id" text,
	"stock_insumo" numeric(14, 4) DEFAULT '0' NOT NULL,
	"proveedor_habitual_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "productos_sku_unique" UNIQUE("sku")
);
--> statement-breakpoint
CREATE TABLE "proveedores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"cuit" text,
	"email" text,
	"telefono" text,
	"notas" text,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "receta_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receta_id" uuid NOT NULL,
	"insumo_id" uuid NOT NULL,
	"cantidad_por_unidad" numeric(14, 4) DEFAULT '0' NOT NULL,
	"unidad" "unidad_insumo" DEFAULT 'kg' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recetas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"producto_id" uuid NOT NULL,
	"numero" integer DEFAULT 1 NOT NULL,
	"vigente_desde" date DEFAULT now() NOT NULL,
	"vigente_hasta" date,
	"notas" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rubros" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rubros_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE "stock_lotes" (
	"producto_id" uuid NOT NULL,
	"lote_id" uuid NOT NULL,
	"unidades_en_deposito" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_lotes_producto_id_lote_id_pk" PRIMARY KEY("producto_id","lote_id"),
	CONSTRAINT "stock_lotes_no_negativo" CHECK ("stock_lotes"."unidades_en_deposito" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sugerencia_archivos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sugerencia_id" uuid NOT NULL,
	"nombre" text NOT NULL,
	"path" text NOT NULL,
	"tipo_mime" text,
	"tamano" integer NOT NULL,
	"subido_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sugerencia_archivos_path_unique" UNIQUE("path")
);
--> statement-breakpoint
CREATE TABLE "sugerencia_comentarios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sugerencia_id" uuid NOT NULL,
	"usuario_id" uuid,
	"texto" text NOT NULL,
	"estado_anterior" text,
	"estado_nuevo" text,
	"prioridad_anterior" text,
	"prioridad_nueva" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sugerencia_lecturas" (
	"sugerencia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"visto_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sugerencia_lecturas_sugerencia_id_usuario_id_pk" PRIMARY KEY("sugerencia_id","usuario_id")
);
--> statement-breakpoint
CREATE TABLE "sugerencias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" integer GENERATED ALWAYS AS IDENTITY (sequence name "sugerencias_numero_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"tipo" text NOT NULL,
	"modulo" text NOT NULL,
	"prioridad" text DEFAULT 'normal' NOT NULL,
	"titulo" text NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	"estado" text DEFAULT 'nuevo' NOT NULL,
	"creado_por" uuid,
	"resuelto_en" timestamp with time zone,
	"resuelto_nota" text,
	"ultima_actividad_en" timestamp with time zone DEFAULT now() NOT NULL,
	"ultima_actividad_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sugerencias_numero_unique" UNIQUE("numero")
);
--> statement-breakpoint
ALTER TABLE "asiento_lineas" ADD CONSTRAINT "asiento_lineas_asiento_id_asientos_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asiento_lineas" ADD CONSTRAINT "asiento_lineas_cuenta_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_compra_id_compras_insumo_id_fk" FOREIGN KEY ("compra_id") REFERENCES "public"."compras_insumo"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_orden_id_ordenes_produccion_id_fk" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes_produccion"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_cc_movimiento_id_cc_movimientos_id_fk" FOREIGN KEY ("cc_movimiento_id") REFERENCES "public"."cc_movimientos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_baja_id_bajas_insumo_id_fk" FOREIGN KEY ("baja_id") REFERENCES "public"."bajas_insumo"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_actor_id_perfiles_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bajas_insumo" ADD CONSTRAINT "bajas_insumo_insumo_id_productos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bajas_insumo" ADD CONSTRAINT "bajas_insumo_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bajas_insumo" ADD CONSTRAINT "bajas_insumo_orden_id_ordenes_produccion_id_fk" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes_produccion"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bajas_insumo" ADD CONSTRAINT "bajas_insumo_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cc_movimientos" ADD CONSTRAINT "cc_movimientos_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cc_movimientos" ADD CONSTRAINT "cc_movimientos_compra_id_compras_insumo_id_fk" FOREIGN KEY ("compra_id") REFERENCES "public"."compras_insumo"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cc_movimientos" ADD CONSTRAINT "cc_movimientos_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cliente_auditoria" ADD CONSTRAINT "cliente_auditoria_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cliente_auditoria" ADD CONSTRAINT "cliente_auditoria_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_modificado_por_perfiles_id_fk" FOREIGN KEY ("modificado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compra_insumo_lineas" ADD CONSTRAINT "compra_insumo_lineas_compra_id_compras_insumo_id_fk" FOREIGN KEY ("compra_id") REFERENCES "public"."compras_insumo"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compra_insumo_lineas" ADD CONSTRAINT "compra_insumo_lineas_insumo_id_productos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras_insumo" ADD CONSTRAINT "compras_insumo_proveedor_id_proveedores_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "public"."proveedores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras_insumo" ADD CONSTRAINT "compras_insumo_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compras_insumo" ADD CONSTRAINT "compras_insumo_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignaciones" ADD CONSTRAINT "consignaciones_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignaciones" ADD CONSTRAINT "consignaciones_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignaciones" ADD CONSTRAINT "consignaciones_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignaciones" ADD CONSTRAINT "consignaciones_movimiento_origen_id_movimientos_id_fk" FOREIGN KEY ("movimiento_origen_id") REFERENCES "public"."movimientos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "costos_fijos" ADD CONSTRAINT "costos_fijos_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_comprobante_asociado_id_facturas_id_fk" FOREIGN KEY ("comprobante_asociado_id") REFERENCES "public"."facturas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_emitido_por_perfiles_id_fk" FOREIGN KEY ("emitido_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lotes" ADD CONSTRAINT "lotes_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minimo_compra_fabrica" ADD CONSTRAINT "minimo_compra_fabrica_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimiento_item_lotes" ADD CONSTRAINT "movimiento_item_lotes_item_id_movimiento_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."movimiento_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimiento_item_lotes" ADD CONSTRAINT "movimiento_item_lotes_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimiento_items" ADD CONSTRAINT "movimiento_items_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimiento_items" ADD CONSTRAINT "movimiento_items_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimiento_items" ADD CONSTRAINT "movimiento_items_consignacion_id_consignaciones_id_fk" FOREIGN KEY ("consignacion_id") REFERENCES "public"."consignaciones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_facturacion_por_perfiles_id_fk" FOREIGN KEY ("facturacion_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orden_lineas" ADD CONSTRAINT "orden_lineas_orden_id_ordenes_produccion_id_fk" FOREIGN KEY ("orden_id") REFERENCES "public"."ordenes_produccion"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orden_lineas" ADD CONSTRAINT "orden_lineas_insumo_id_productos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ordenes_produccion" ADD CONSTRAINT "ordenes_produccion_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ordenes_produccion" ADD CONSTRAINT "ordenes_produccion_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ordenes_produccion" ADD CONSTRAINT "ordenes_produccion_receta_id_recetas_id_fk" FOREIGN KEY ("receta_id") REFERENCES "public"."recetas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ordenes_produccion" ADD CONSTRAINT "ordenes_produccion_minimo_compra_id_minimo_compra_fabrica_id_fk" FOREIGN KEY ("minimo_compra_id") REFERENCES "public"."minimo_compra_fabrica"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ordenes_produccion" ADD CONSTRAINT "ordenes_produccion_movimiento_entrada_id_movimientos_id_fk" FOREIGN KEY ("movimiento_entrada_id") REFERENCES "public"."movimientos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ordenes_produccion" ADD CONSTRAINT "ordenes_produccion_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_fabricacion" ADD CONSTRAINT "precios_fabricacion_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_fabricacion" ADD CONSTRAINT "precios_fabricacion_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precios_venta" ADD CONSTRAINT "precios_venta_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_rubro_id_rubros_id_fk" FOREIGN KEY ("rubro_id") REFERENCES "public"."rubros"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_proveedor_habitual_id_proveedores_id_fk" FOREIGN KEY ("proveedor_habitual_id") REFERENCES "public"."proveedores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receta_lineas" ADD CONSTRAINT "receta_lineas_receta_id_recetas_id_fk" FOREIGN KEY ("receta_id") REFERENCES "public"."recetas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receta_lineas" ADD CONSTRAINT "receta_lineas_insumo_id_productos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recetas" ADD CONSTRAINT "recetas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_lotes" ADD CONSTRAINT "stock_lotes_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_lotes" ADD CONSTRAINT "stock_lotes_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_archivos" ADD CONSTRAINT "sugerencia_archivos_sugerencia_id_sugerencias_id_fk" FOREIGN KEY ("sugerencia_id") REFERENCES "public"."sugerencias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_archivos" ADD CONSTRAINT "sugerencia_archivos_subido_por_perfiles_id_fk" FOREIGN KEY ("subido_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_comentarios" ADD CONSTRAINT "sugerencia_comentarios_sugerencia_id_sugerencias_id_fk" FOREIGN KEY ("sugerencia_id") REFERENCES "public"."sugerencias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_comentarios" ADD CONSTRAINT "sugerencia_comentarios_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_lecturas" ADD CONSTRAINT "sugerencia_lecturas_sugerencia_id_sugerencias_id_fk" FOREIGN KEY ("sugerencia_id") REFERENCES "public"."sugerencias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_lecturas" ADD CONSTRAINT "sugerencia_lecturas_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencias" ADD CONSTRAINT "sugerencias_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencias" ADD CONSTRAINT "sugerencias_ultima_actividad_por_perfiles_id_fk" FOREIGN KEY ("ultima_actividad_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_auditoria_cliente_idx" ON "cliente_auditoria" USING btree ("cliente_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "clientes_doc_unico" ON "clientes" USING btree ("doc_tipo","doc_numero") WHERE "clientes"."doc_tipo" <> 'sin_doc';--> statement-breakpoint
CREATE UNIQUE INDEX "facturas_comprobante_unico" ON "facturas" USING btree ("tipo_comprobante","punto_venta","numero");--> statement-breakpoint
CREATE INDEX "sugerencia_archivos_sugerencia_idx" ON "sugerencia_archivos" USING btree ("sugerencia_id");--> statement-breakpoint
CREATE INDEX "sugerencia_comentarios_sugerencia_idx" ON "sugerencia_comentarios" USING btree ("sugerencia_id","created_at");