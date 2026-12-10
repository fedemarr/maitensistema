-- Adenda v1.7 — precio editable en bruto o neto (el tipeado manda) y condición de venta del comprobante.
ALTER TABLE "movimiento_items" ADD COLUMN "precio_bruto" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "movimiento_items" ADD COLUMN "precio_ancla" text DEFAULT 'neto' NOT NULL;--> statement-breakpoint
ALTER TABLE "movimiento_items" ADD CONSTRAINT "movimiento_items_precio_ancla_check" CHECK ("precio_ancla" IN ('bruto', 'neto'));--> statement-breakpoint
-- Ítems existentes: bruto = neto × 1,21 redondeado, ancla NETO (§5). Las facturas emitidas no se tocan.
UPDATE "movimiento_items" SET "precio_bruto" = round("precio_neto" * 1.21, 2) WHERE "precio_neto" IS NOT NULL;--> statement-breakpoint
-- Condición de venta informada en el comprobante (RG 1415), congelada al emitir.
ALTER TABLE "facturas" ADD COLUMN "condicion_venta" text;
