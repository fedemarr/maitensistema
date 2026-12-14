-- Adenda v1.12 — Consignaciones por cliente, rendición, plazo y remito.
CREATE TABLE "configuracion_consignacion" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"plazo_dias" integer DEFAULT 30 NOT NULL,
	"aviso_dias" integer DEFAULT 7 NOT NULL,
	"remito_tipo" text DEFAULT 'X' NOT NULL,
	"remito_leyenda" text DEFAULT 'Mercadería entregada en consignación. No constituye venta. Sujeta a rendición antes del {fecha}.' NOT NULL
);
--> statement-breakpoint
INSERT INTO "configuracion_consignacion"("id") VALUES (1) ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TABLE "remitos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"punto_venta" integer NOT NULL,
	"numero" integer NOT NULL,
	"tipo" text DEFAULT 'X' NOT NULL,
	"fecha" date NOT NULL,
	"cliente_id" uuid NOT NULL,
	"movimiento_id" uuid,
	"rendir_antes_de" date NOT NULL,
	"observaciones" text,
	"lineas" text NOT NULL,
	"enviado_a" text,
	"enviado_en" timestamp with time zone,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "remitos_pv_numero" ON "remitos" USING btree ("punto_venta","numero");
--> statement-breakpoint
ALTER TABLE "remitos" ADD CONSTRAINT "remitos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "remitos" ADD CONSTRAINT "remitos_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "remitos" ADD CONSTRAINT "remitos_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "rendiciones_consignacion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"usuario_id" uuid,
	"cobro" text NOT NULL,
	"comprobante" text,
	"nuevo_plazo" date,
	"venta_movimiento_id" uuid,
	"devolucion_movimiento_id" uuid,
	"recibo_id" uuid,
	"unidades_vendidas" integer DEFAULT 0 NOT NULL,
	"unidades_devueltas" integer DEFAULT 0 NOT NULL,
	"no_aptas" integer DEFAULT 0 NOT NULL,
	"importe_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"lineas" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rendiciones_consignacion" ADD CONSTRAINT "rendiciones_consignacion_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rendiciones_consignacion" ADD CONSTRAINT "rendiciones_consignacion_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rendiciones_consignacion" ADD CONSTRAINT "rendiciones_consignacion_venta_movimiento_id_movimientos_id_fk" FOREIGN KEY ("venta_movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rendiciones_consignacion" ADD CONSTRAINT "rendiciones_consignacion_devolucion_movimiento_id_movimientos_id_fk" FOREIGN KEY ("devolucion_movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rendiciones_consignacion" ADD CONSTRAINT "rendiciones_consignacion_recibo_id_documentos_tesoreria_id_fk" FOREIGN KEY ("recibo_id") REFERENCES "public"."documentos_tesoreria"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- "vence" pasa a "rendir_antes_de" (D-89): no se confunde con el vencimiento del lote.
ALTER TABLE "consignaciones" RENAME COLUMN "vence" TO "rendir_antes_de";
--> statement-breakpoint
ALTER TABLE "consignaciones" ADD COLUMN "remito_id" uuid;
--> statement-breakpoint
ALTER TABLE "consignaciones" ADD CONSTRAINT "consignaciones_remito_id_remitos_id_fk" FOREIGN KEY ("remito_id") REFERENCES "public"."remitos"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "rendicion_id" uuid;
--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_rendicion_id_rendiciones_consignacion_id_fk" FOREIGN KEY ("rendicion_id") REFERENCES "public"."rendiciones_consignacion"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "movimiento_items" ADD COLUMN "apto" boolean;
--> statement-breakpoint
-- D-90: 1.1.3 es lo que está en el depósito; lo que está en clientes ya vive en 1.1.5.
UPDATE "plan_cuentas" SET "nombre" = 'Mercadería en depósito' WHERE "codigo" = '1.1.3' AND "nombre" = 'Mercadería';
--> statement-breakpoint
-- D-87 (§4): una venta pendiente de facturar no tiene deuda ni asiento hasta el
-- comprobante. Se retiran los que se habían generado al crear (sin cobros imputados).
DELETE FROM "asiento_lineas" WHERE "asiento_id" IN (
	SELECT a."id" FROM "asientos" a JOIN "movimientos" m ON m."id" = a."movimiento_id"
	WHERE a."origen" = 'movimiento' AND m."tipo" IN ('venta', 'venta_consignacion') AND m."estado_facturacion" = 'pendiente'
);
--> statement-breakpoint
DELETE FROM "asientos" a USING "movimientos" m
WHERE m."id" = a."movimiento_id" AND a."origen" = 'movimiento'
	AND m."tipo" IN ('venta', 'venta_consignacion') AND m."estado_facturacion" = 'pendiente';
--> statement-breakpoint
DELETE FROM "cc_movimientos" c USING "movimientos" m
WHERE m."id" = c."movimiento_id" AND c."origen" = 'venta_credito' AND m."estado_facturacion" = 'pendiente'
	AND NOT EXISTS (SELECT 1 FROM "tesoreria_imputaciones" ti WHERE ti."movimiento_id" = m."id");
--> statement-breakpoint
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['configuracion_consignacion','remitos','rendiciones_consignacion'] LOOP
EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
EXECUTE format('CREATE POLICY lectura_perfiles ON %I FOR SELECT TO authenticated USING (exists(select 1 from perfiles where id = auth.uid() and activo))', t);
END LOOP; END $$;
