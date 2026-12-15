CREATE TABLE "inicio_vistos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"tipo_linea" text NOT NULL,
	"clave" text NOT NULL,
	"firma" text NOT NULL,
	"fecha" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inicio_vistos" ADD CONSTRAINT "inicio_vistos_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "inicio_vistos_unico" ON "inicio_vistos" USING btree ("usuario_id","tipo_linea","clave");
--> statement-breakpoint
ALTER TABLE "inicio_vistos" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY lectura_propia ON "inicio_vistos" FOR SELECT TO authenticated USING (usuario_id = auth.uid());
