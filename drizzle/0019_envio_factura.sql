ALTER TABLE "movimiento_items" ADD COLUMN "tipo_item" text DEFAULT 'PRODUCTO' NOT NULL;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "envio_cobrado_bruto" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "envio_cobrado_neto" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "envio_descripcion" text;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "envio_costo_tienda" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "envio_origen" text;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "tiendanube_total" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "pedidos_tiendanube" ADD COLUMN "pedido_json" text;
--> statement-breakpoint
ALTER TABLE facturas ADD COLUMN ingresos_json text;
--> statement-breakpoint
INSERT INTO plan_cuentas(codigo,nombre,rubro,tipo) VALUES('4.1.3','Ingresos por envíos cobrados','Ingresos','rpos') ON CONFLICT(codigo) DO NOTHING;
