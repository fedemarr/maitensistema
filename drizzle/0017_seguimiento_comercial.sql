ALTER TYPE "public"."tipo_cliente" ADD VALUE IF NOT EXISTS 'groomer';
--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "provincia" text;
--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "localidad" text;
--> statement-breakpoint
CREATE TABLE "etiquetas_seguimiento" (
	"id" integer PRIMARY KEY NOT NULL,
	"color" text NOT NULL,
	"nombre" text NOT NULL,
	"orden" integer NOT NULL
);
--> statement-breakpoint
INSERT INTO "etiquetas_seguimiento" ("id","color","nombre","orden") VALUES
	(1,'#4A6741','Alto potencial',1),
	(2,'#3B6FA0','Distribuidor / mayorista',2),
	(3,'#7A5BA8','Influencer',3),
	(4,'#9A978C','Baja prioridad',4),
	(5,'#2A9D8F','(libre)',5);
--> statement-breakpoint
CREATE TABLE "configuracion_seguimiento" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"dias_frio" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "configuracion_seguimiento" ("id") VALUES (1);
--> statement-breakpoint
CREATE TABLE "prospectos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"tipo" "tipo_cliente" DEFAULT 'pet_shop' NOT NULL,
	"contacto" text,
	"telefono" text,
	"mail" text,
	"instagram" text,
	"direccion" text,
	"provincia" text,
	"localidad" text,
	"canal" text,
	"responsable_id" uuid,
	"notas" text,
	"etapa" text DEFAULT 'PROSPECTO' NOT NULL,
	"etiquetas" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"perdido_motivo" text,
	"perdido_en" date,
	"fecha_alta" date NOT NULL,
	"fecha_primera_compra" date,
	"cliente_id" uuid,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospecto_acciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prospecto_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"fecha" date NOT NULL,
	"nota" text,
	"usuario_id" uuid,
	"hecha" boolean DEFAULT false NOT NULL,
	"hecha_en" timestamp with time zone,
	"etapa_desde" text,
	"etapa_hasta" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "prospecto_id" uuid;
--> statement-breakpoint
ALTER TABLE "prospectos" ADD CONSTRAINT "prospectos_responsable_id_perfiles_id_fk" FOREIGN KEY ("responsable_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "prospectos" ADD CONSTRAINT "prospectos_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "prospectos" ADD CONSTRAINT "prospectos_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "prospecto_acciones" ADD CONSTRAINT "prospecto_acciones_prospecto_id_prospectos_id_fk" FOREIGN KEY ("prospecto_id") REFERENCES "public"."prospectos"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "prospecto_acciones" ADD CONSTRAINT "prospecto_acciones_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_prospecto_id_prospectos_id_fk" FOREIGN KEY ("prospecto_id") REFERENCES "public"."prospectos"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "prospectos_cliente_unico" ON "prospectos" USING btree ("cliente_id");
--> statement-breakpoint
CREATE INDEX "prospecto_acciones_prospecto" ON "prospecto_acciones" ("prospecto_id", "hecha");
--> statement-breakpoint
CREATE INDEX "movimientos_prospecto" ON "movimientos" ("prospecto_id") WHERE "prospecto_id" IS NOT NULL;
--> statement-breakpoint
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['etiquetas_seguimiento','configuracion_seguimiento','prospectos','prospecto_acciones'] LOOP
EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
EXECUTE format('CREATE POLICY lectura_perfiles ON %I FOR SELECT TO authenticated USING (exists(select 1 from perfiles where id = auth.uid() and activo))', t);
END LOOP; END $$;
