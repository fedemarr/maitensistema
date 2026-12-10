-- Adenda v1.5 — Estado de facturación por venta, facturas externas y "Consumidor final".
-- estado_facturacion: 'pendiente' | 'sistema' | 'externa' | 'sin_comprobante'; NULL en tipos que no son venta.
ALTER TABLE "movimientos" ADD COLUMN "estado_facturacion" text;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "facturacion_por" uuid;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "facturacion_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_facturacion_por_perfiles_id_fk" FOREIGN KEY ("facturacion_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_estado_facturacion_check" CHECK ("estado_facturacion" IS NULL OR "estado_facturacion" IN ('pendiente', 'sistema', 'externa', 'sin_comprobante'));--> statement-breakpoint
-- Factura externa: fecha de emisión que cargó Nati y PDF opcional (bucket privado).
ALTER TABLE "facturas" ADD COLUMN "fecha_emision" date;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "pdf_path" text;--> statement-breakpoint
-- D-35: un tipo + punto de venta + número no puede existir dos veces.
CREATE UNIQUE INDEX "facturas_comprobante_unico" ON "facturas" ("tipo_comprobante", "punto_venta", "numero");--> statement-breakpoint
CREATE INDEX "movimientos_estado_facturacion_idx" ON "movimientos" ("estado_facturacion") WHERE "estado_facturacion" = 'pendiente';--> statement-breakpoint
-- Backfill (§7): con factura del sistema → sistema; con externa → externa; el resto de las ventas → pendiente.
UPDATE "movimientos" m SET "estado_facturacion" = CASE
    WHEN EXISTS (SELECT 1 FROM "facturas" f WHERE f."movimiento_id" = m."id" AND f."tipo_comprobante" IN ('A','B','C') AND f."origen" = 'sistema') THEN 'sistema'
    WHEN EXISTS (SELECT 1 FROM "facturas" f WHERE f."movimiento_id" = m."id" AND f."tipo_comprobante" IN ('A','B','C') AND f."origen" = 'externa') THEN 'externa'
    ELSE 'pendiente' END
  WHERE m."tipo" IN ('venta', 'venta_consignacion');--> statement-breakpoint
-- D-37: cliente genérico para la venta no identificada (default del formulario).
INSERT INTO "clientes" ("razon_social", "nombre_fantasia", "tipo", "doc_tipo", "condicion_iva", "notas")
SELECT 'Consumidor final', 'Consumidor final', 'particular', 'sin_doc', 'consumidor_final',
       'Cliente genérico (adenda v1.5 D-37): ventas sin cliente identificado. No borrar.'
WHERE NOT EXISTS (SELECT 1 FROM "clientes" WHERE "razon_social" = 'Consumidor final');--> statement-breakpoint
INSERT INTO storage.buckets ("id", "name", "public", "file_size_limit")
VALUES ('facturas-externas', 'facturas-externas', false, 10485760)
ON CONFLICT ("id") DO NOTHING;
