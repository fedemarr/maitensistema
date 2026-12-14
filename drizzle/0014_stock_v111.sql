CREATE TABLE "configuracion_stock" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"umbral_amarillo_dias" integer DEFAULT 90 NOT NULL,
	"umbral_rojo_dias" integer DEFAULT 30 NOT NULL,
	"vencido_bloquea" boolean DEFAULT true NOT NULL,
	"elaboracion_origen" text DEFAULT 'CIERRE_ORDEN' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conteo_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conteo_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"lote_id" uuid NOT NULL,
	"segun_sistema" integer NOT NULL,
	"contado" integer,
	"diferencia" integer,
	"motivo_id" uuid,
	"nota" text,
	"ppp" numeric(14, 2) DEFAULT '0' NOT NULL,
	"movimiento_id" uuid,
	CONSTRAINT "conteo_no_negativo" CHECK ("conteo_lineas"."contado" is null or "conteo_lineas"."contado" >= 0)
);
--> statement-breakpoint
CREATE TABLE "conteos_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fecha" date NOT NULL,
	"usuario_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"producto_id" uuid,
	"lote_id" uuid,
	"estado" text DEFAULT 'BORRADOR' NOT NULL,
	"lotes_contados" integer DEFAULT 0 NOT NULL,
	"lotes_con_diferencia" integer DEFAULT 0 NOT NULL,
	"faltante_u" integer DEFAULT 0 NOT NULL,
	"sobrante_u" integer DEFAULT 0 NOT NULL,
	"impacto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"asiento_id" uuid,
	"confirmado_en" timestamp with time zone,
	"destino_baja" text,
	"retirar_consignacion" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "motivos_ajuste" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"tratamiento" text NOT NULL,
	"cuenta_contable_id" uuid,
	"activo" boolean DEFAULT true NOT NULL,
	CONSTRAINT "motivos_ajuste_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
ALTER TABLE "lotes" ADD COLUMN "fecha_elaboracion" date;--> statement-breakpoint
ALTER TABLE "lotes" ADD COLUMN "fecha_vencimiento" date;--> statement-breakpoint
ALTER TABLE "lotes" ADD COLUMN "vencimiento_origen" text DEFAULT 'PENDIENTE' NOT NULL;--> statement-breakpoint
ALTER TABLE "lotes" ADD COLUMN "vencimiento_motivo" text;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "conteo_id" uuid;--> statement-breakpoint
ALTER TABLE "productos" ADD COLUMN "vida_util_meses" integer;--> statement-breakpoint
ALTER TABLE "conteo_lineas" ADD CONSTRAINT "conteo_lineas_conteo_id_conteos_stock_id_fk" FOREIGN KEY ("conteo_id") REFERENCES "public"."conteos_stock"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteo_lineas" ADD CONSTRAINT "conteo_lineas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteo_lineas" ADD CONSTRAINT "conteo_lineas_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteo_lineas" ADD CONSTRAINT "conteo_lineas_motivo_id_motivos_ajuste_id_fk" FOREIGN KEY ("motivo_id") REFERENCES "public"."motivos_ajuste"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteo_lineas" ADD CONSTRAINT "conteo_lineas_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteos_stock" ADD CONSTRAINT "conteos_stock_usuario_id_perfiles_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."perfiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteos_stock" ADD CONSTRAINT "conteos_stock_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteos_stock" ADD CONSTRAINT "conteos_stock_lote_id_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."lotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conteos_stock" ADD CONSTRAINT "conteos_stock_asiento_id_asientos_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "motivos_ajuste" ADD CONSTRAINT "motivos_ajuste_cuenta_contable_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_contable_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conteo_linea_lote" ON "conteo_lineas" USING btree ("conteo_id","producto_id","lote_id");--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_conteo_id_conteos_stock_id_fk" FOREIGN KEY ("conteo_id") REFERENCES "public"."conteos_stock"("id") ON DELETE no action ON UPDATE no action;INSERT INTO configuracion_stock(id) VALUES(1) ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_cuentas(codigo,nombre,rubro,tipo) VALUES('5.1.8','Faltantes y bajas de inventario','Gastos','rneg'),('4.2.2','Sobrantes de inventario','Ingresos','rpos') ON CONFLICT(codigo) DO NOTHING;
--> statement-breakpoint
INSERT INTO motivos_ajuste(nombre,tratamiento,cuenta_contable_id) VALUES
('Conteo (diferencia sin causa conocida)','FALTANTE_SOBRANTE',(select id from plan_cuentas where codigo='5.1.8')),
('Rotura o derrame','BAJA',(select id from plan_cuentas where codigo='5.1.8')),
('Vencido','BAJA',(select id from plan_cuentas where codigo='5.1.8')),
('Error de carga','FALTANTE_SOBRANTE',(select id from plan_cuentas where codigo='5.1.8')),
('Apertura de stock','APERTURA',(select id from plan_cuentas where codigo='3.1.1')) ON CONFLICT(nombre) DO NOTHING;
--> statement-breakpoint
-- Solo fechas respaldadas por órdenes cerradas. No se inventa la vida útil.
UPDATE lotes l SET fecha_elaboracion=o.fecha FROM (SELECT lote_id,min(fecha_cierre) fecha FROM ordenes_produccion WHERE estado='cerrada' GROUP BY lote_id HAVING count(distinct fecha_cierre)=1) o WHERE o.lote_id=l.id;
--> statement-breakpoint
-- Pagos históricos: imputación FIFO sin repetir CC ni asiento.
DO $$ DECLARE p record; c record; doc uuid; resta numeric; toma numeric; num integer; BEGIN
FOR p IN SELECT cc.* FROM cc_movimientos cc WHERE cc.entidad_tipo='proveedor' AND cc.origen='pago' AND cc.debe>0
 AND NOT EXISTS(SELECT 1 FROM documentos_tesoreria d WHERE d.tipo='orden_pago' AND d.tercero_id=cc.entidad_id AND (d.descripcion='Migración pago histórico · '||cc.id::text OR (d.descripcion=cc.concepto AND d.fecha=cc.fecha))) ORDER BY cc.fecha,cc.created_at,cc.id LOOP
 SELECT coalesce(max(numero),0)+1 INTO num FROM documentos_tesoreria WHERE tipo='orden_pago';
 INSERT INTO documentos_tesoreria(tipo,numero,tercero_id,fecha,descripcion,total,creado_por,asiento_id) VALUES('orden_pago',num,p.entidad_id,p.fecha,'Migración pago histórico · '||p.id::text,p.debe,p.creado_por,(SELECT id FROM asientos WHERE cc_movimiento_id=p.id LIMIT 1)) RETURNING id INTO doc;
 resta:=p.debe;
 FOR c IN SELECT * FROM comprobantes_proveedor WHERE proveedor_id=p.entidad_id AND origen='compra_insumos' AND numero LIKE 'MIG-%' AND estado='confirmado' AND pagado<total ORDER BY fecha_emision,created_at,id FOR UPDATE LOOP
 EXIT WHEN resta<=0; toma:=least(resta,c.total-c.pagado);
 INSERT INTO tesoreria_imputaciones(documento_id,comprobante_proveedor_id,importe) VALUES(doc,c.id,toma);
 UPDATE comprobantes_proveedor SET pagado=pagado+toma WHERE id=c.id;resta:=resta-toma;
 END LOOP;
 UPDATE documentos_tesoreria SET imputado=p.debe-resta,a_cuenta=resta WHERE id=doc;
END LOOP;END $$;
--> statement-breakpoint
UPDATE comprobantes_proveedor SET estado_pago=CASE WHEN pagado>=total-0.005 THEN 'pagada' WHEN pagado>0 THEN 'parcial' ELSE 'pendiente' END WHERE numero LIKE 'MIG-%' AND origen='compra_insumos' AND estado='confirmado';
--> statement-breakpoint
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['configuracion_stock','motivos_ajuste','conteos_stock','conteo_lineas'] LOOP
EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
EXECUTE format('CREATE POLICY lectura_perfiles ON %I FOR SELECT TO authenticated USING (exists(select 1 from perfiles where id=auth.uid() and activo))',t);
END LOOP;END $$;
