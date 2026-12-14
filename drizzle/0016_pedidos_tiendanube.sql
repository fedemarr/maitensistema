CREATE TABLE "pedidos_tiendanube" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" text NOT NULL,
	"numero" integer,
	"fecha_pedido" date,
	"comprador" text,
	"total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"estado_pago" text,
	"estado_tienda" text,
	"resultado" text NOT NULL,
	"avisos" text DEFAULT '[]' NOT NULL,
	"error" text,
	"movimiento_id" uuid,
	"ultimo_origen" text,
	"intentos" integer DEFAULT 1 NOT NULL,
	"revisado_por" uuid,
	"revisado_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedidos_tiendanube_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
ALTER TABLE "pedidos_tiendanube" ADD CONSTRAINT "pedidos_tiendanube_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "pedidos_tiendanube" ADD CONSTRAINT "pedidos_tiendanube_revisado_por_perfiles_id_fk" FOREIGN KEY ("revisado_por") REFERENCES "public"."perfiles"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Lo que ya entró antes de este registro (ventas con origen Tienda Nube).
INSERT INTO "pedidos_tiendanube" ("order_id","numero","fecha_pedido","resultado","movimiento_id","ultimo_origen","created_at")
SELECT split_part(m."origen_externo", ':', 2),
       nullif(substring(m."observaciones" from '#(\d+)'), '')::int,
       m."fecha", 'cargado', m."id", 'historico', m."created_at"
FROM "movimientos" m
WHERE m."origen_externo" LIKE 'tiendanube:%'
ON CONFLICT ("order_id") DO NOTHING;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "pedidos_tiendanube" ENABLE ROW LEVEL SECURITY;
CREATE POLICY lectura_perfiles ON "pedidos_tiendanube" FOR SELECT TO authenticated USING (exists(select 1 from perfiles where id = auth.uid() and activo));
END $$;
