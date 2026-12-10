-- Adenda v1.4: módulo Clientes. nombre → razon_social, email → mail_contacto,
-- cuit → doc_tipo + doc_numero (11 dígitos = CUIT, 7-8 = DNI, resto = sin doc).
ALTER TABLE "clientes" RENAME COLUMN "nombre" TO "razon_social";--> statement-breakpoint
ALTER TABLE "clientes" RENAME COLUMN "email" TO "mail_contacto";--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "nombre_fantasia" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "doc_tipo" text DEFAULT 'sin_doc' NOT NULL;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "doc_numero" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "dom_calle" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "dom_localidad" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "dom_provincia" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "dom_cp" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "contacto_nombre" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "contacto_rol" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "mail_facturacion" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "direccion_entrega" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "condicion_pago" text DEFAULT 'contado' NOT NULL;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "plazo_dias" integer;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "canal" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "socia_responsable" text;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "padron_consultado_el" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "creado_por" uuid;--> statement-breakpoint
ALTER TABLE "clientes" ADD COLUMN "modificado_por" uuid;--> statement-breakpoint
UPDATE "clientes" SET
  "doc_tipo" = CASE
    WHEN length(regexp_replace(coalesce("cuit", ''), '\D', '', 'g')) = 11 THEN 'cuit'
    WHEN length(regexp_replace(coalesce("cuit", ''), '\D', '', 'g')) BETWEEN 7 AND 8 THEN 'dni'
    ELSE 'sin_doc' END,
  "doc_numero" = CASE
    WHEN length(regexp_replace(coalesce("cuit", ''), '\D', '', 'g')) IN (7, 8, 11)
      THEN regexp_replace("cuit", '\D', '', 'g')
    ELSE NULL END,
  -- Un documento con formato raro no se pierde: queda en las notas.
  "notas" = CASE
    WHEN coalesce("cuit", '') <> ''
      AND length(regexp_replace("cuit", '\D', '', 'g')) NOT IN (7, 8, 11)
      THEN concat_ws(E'\n', "notas", 'Documento anterior (formato no reconocido): ' || "cuit")
    ELSE "notas" END;--> statement-breakpoint
ALTER TABLE "clientes" DROP COLUMN "cuit";--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_modificado_por_perfiles_id_fk" FOREIGN KEY ("modificado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clientes_doc_unico" ON "clientes" ("doc_tipo","doc_numero") WHERE "clientes"."doc_tipo" <> 'sin_doc';--> statement-breakpoint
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
ALTER TABLE "cliente_auditoria" ADD CONSTRAINT "cliente_auditoria_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cliente_auditoria" ADD CONSTRAINT "cliente_auditoria_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cliente_auditoria_cliente_idx" ON "cliente_auditoria" ("cliente_id","created_at");--> statement-breakpoint
ALTER TABLE "cliente_auditoria" ENABLE ROW LEVEL SECURITY;
