CREATE TABLE "sugerencias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" integer GENERATED ALWAYS AS IDENTITY NOT NULL,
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
CREATE TABLE "sugerencia_lecturas" (
	"sugerencia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"visto_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sugerencia_lecturas_sugerencia_id_usuario_id_pk" PRIMARY KEY("sugerencia_id","usuario_id")
);
--> statement-breakpoint
ALTER TABLE "sugerencias" ADD CONSTRAINT "sugerencias_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencias" ADD CONSTRAINT "sugerencias_ultima_actividad_por_perfiles_id_fk" FOREIGN KEY ("ultima_actividad_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_comentarios" ADD CONSTRAINT "sugerencia_comentarios_sugerencia_id_sugerencias_id_fk" FOREIGN KEY ("sugerencia_id") REFERENCES "public"."sugerencias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_comentarios" ADD CONSTRAINT "sugerencia_comentarios_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_archivos" ADD CONSTRAINT "sugerencia_archivos_sugerencia_id_sugerencias_id_fk" FOREIGN KEY ("sugerencia_id") REFERENCES "public"."sugerencias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_archivos" ADD CONSTRAINT "sugerencia_archivos_subido_por_perfiles_id_fk" FOREIGN KEY ("subido_por") REFERENCES "public"."perfiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_lecturas" ADD CONSTRAINT "sugerencia_lecturas_sugerencia_id_sugerencias_id_fk" FOREIGN KEY ("sugerencia_id") REFERENCES "public"."sugerencias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sugerencia_lecturas" ADD CONSTRAINT "sugerencia_lecturas_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sugerencia_comentarios_sugerencia_idx" ON "sugerencia_comentarios" ("sugerencia_id","created_at");--> statement-breakpoint
CREATE INDEX "sugerencia_archivos_sugerencia_idx" ON "sugerencia_archivos" ("sugerencia_id");--> statement-breakpoint
-- Bucket privado para los adjuntos (máx. 10 MB por archivo). Se sube con URL
-- firmada desde el server (service_role), así que no necesita políticas de
-- escritura para `authenticated`.
INSERT INTO storage.buckets ("id", "name", "public", "file_size_limit")
VALUES ('sugerencias', 'sugerencias', false, 10485760)
ON CONFLICT ("id") DO NOTHING;
