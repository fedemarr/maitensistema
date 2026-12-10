CREATE TABLE "borradores_factura" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"datos" text NOT NULL,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comprobantes_proveedor" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proveedor_id" uuid NOT NULL,
	"rubro_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"numero" text NOT NULL,
	"fecha_emision" date NOT NULL,
	"vencimiento" date NOT NULL,
	"periodo_devengado" text NOT NULL,
	"neto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"alicuota_iva" numeric(5, 2) DEFAULT '0' NOT NULL,
	"iva" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"pagado" numeric(14, 2) DEFAULT '0' NOT NULL,
	"estado_pago" text DEFAULT 'pendiente' NOT NULL,
	"sin_respaldo_fiscal" boolean DEFAULT false NOT NULL,
	"pdf_path" text,
	"origen" text DEFAULT 'manual' NOT NULL,
	"origen_id" uuid,
	"asiento_id" uuid,
	"estado" text DEFAULT 'confirmado' NOT NULL,
	"anulado_motivo" text,
	"anulado_en" timestamp with time zone,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cuentas_tesoreria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" text NOT NULL,
	"tipo" text NOT NULL,
	"cuenta_contable_id" uuid NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documentos_tesoreria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" integer NOT NULL,
	"tipo" text NOT NULL,
	"tercero_id" uuid,
	"fecha" date NOT NULL,
	"descripcion" text NOT NULL,
	"total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"imputado" numeric(14, 2) DEFAULT '0' NOT NULL,
	"a_cuenta" numeric(14, 2) DEFAULT '0' NOT NULL,
	"diferencia_tipo" text,
	"credito_usado" numeric(14, 2) DEFAULT '0' NOT NULL,
	"estado" text DEFAULT 'confirmado' NOT NULL,
	"asiento_id" uuid,
	"asiento_reversion_id" uuid,
	"anulado_por" uuid,
	"anulado_en" timestamp with time zone,
	"anulado_motivo" text,
	"enviado_en" timestamp with time zone,
	"envio_error" text,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extracto_lineas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"fecha_valor" date,
	"codigo" text,
	"descripcion" text NOT NULL,
	"detalle" text,
	"documento" text,
	"oficina" text,
	"cuit" text,
	"importe" numeric(14, 2) DEFAULT '0' NOT NULL,
	"saldo" numeric(14, 2),
	"huella" text NOT NULL,
	"crudo" text NOT NULL,
	"movimiento_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extracto_lineas_huella_unique" UNIQUE("huella")
);
--> statement-breakpoint
CREATE TABLE "movimientos_tesoreria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"documento_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"importe" numeric(14, 2) DEFAULT '0' NOT NULL,
	"descripcion" text NOT NULL,
	"referencia" text,
	"extracto_linea_id" uuid,
	"excluido" boolean DEFAULT false NOT NULL,
	"regla_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "puntos_control" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cuenta_id" uuid NOT NULL,
	"fecha" date NOT NULL,
	"saldo" numeric(14, 2) DEFAULT '0' NOT NULL,
	"estado" text DEFAULT 'cerrado' NOT NULL,
	"creado_por" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reglas_conciliacion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cuenta_id" uuid,
	"codigo" text,
	"patron" text,
	"cuenta_contable_id" uuid NOT NULL,
	"automatica" boolean DEFAULT false NOT NULL,
	"tope" numeric(14, 2) DEFAULT '0' NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"usos" integer DEFAULT 0 NOT NULL,
	"ultima_vez" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tesoreria_imputaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"documento_id" uuid NOT NULL,
	"factura_id" uuid,
	"movimiento_id" uuid,
	"comprobante_proveedor_id" uuid,
	"importe" numeric(14, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "facturas" ALTER COLUMN "movimiento_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "asientos" ADD COLUMN "periodo_devengado" text;--> statement-breakpoint
ALTER TABLE "asientos" ADD COLUMN "reversion_de_id" uuid;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "cliente_id" uuid;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "cliente_snapshot" text;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "items_json" text;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "observaciones" text;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "asiento_id" uuid;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "cobrado" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "vence" date;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "estado_cobro" text DEFAULT 'pendiente' NOT NULL;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "solicitud_id" text;--> statement-breakpoint
ALTER TABLE "facturas" ADD COLUMN "estado_emision" text DEFAULT 'autorizada' NOT NULL;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "cobrado" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "vence" date;--> statement-breakpoint
ALTER TABLE "movimientos" ADD COLUMN "estado_cobro" text DEFAULT 'pendiente' NOT NULL;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "nombre_fantasia" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "condicion_iva" text DEFAULT 'responsable_inscripto' NOT NULL;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "domicilio" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "contacto_nombre" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "contacto_rol" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "mail_pago" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "rubro_habitual_id" uuid;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "plazo_dias" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "forma_pago" text DEFAULT 'transferencia' NOT NULL;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "socia" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "cbu" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "alias" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "banco" text;--> statement-breakpoint
ALTER TABLE "proveedores" ADD COLUMN "titular" text;--> statement-breakpoint
ALTER TABLE "rubros" ADD COLUMN "tipo" text DEFAULT 'GASTO' NOT NULL;--> statement-breakpoint
ALTER TABLE "rubros" ADD COLUMN "cuenta_contable_id" uuid;--> statement-breakpoint
ALTER TABLE "borradores_factura" ADD CONSTRAINT "borradores_factura_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes_proveedor" ADD CONSTRAINT "comprobantes_proveedor_proveedor_id_proveedores_id_fk" FOREIGN KEY ("proveedor_id") REFERENCES "public"."proveedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes_proveedor" ADD CONSTRAINT "comprobantes_proveedor_rubro_id_rubros_id_fk" FOREIGN KEY ("rubro_id") REFERENCES "public"."rubros"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes_proveedor" ADD CONSTRAINT "comprobantes_proveedor_asiento_id_asientos_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comprobantes_proveedor" ADD CONSTRAINT "comprobantes_proveedor_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cuentas_tesoreria" ADD CONSTRAINT "cuentas_tesoreria_cuenta_contable_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_contable_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_tesoreria" ADD CONSTRAINT "documentos_tesoreria_asiento_id_asientos_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_tesoreria" ADD CONSTRAINT "documentos_tesoreria_asiento_reversion_id_asientos_id_fk" FOREIGN KEY ("asiento_reversion_id") REFERENCES "public"."asientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_tesoreria" ADD CONSTRAINT "documentos_tesoreria_anulado_por_perfiles_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "public"."perfiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_tesoreria" ADD CONSTRAINT "documentos_tesoreria_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracto_lineas" ADD CONSTRAINT "extracto_lineas_cuenta_id_cuentas_tesoreria_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas_tesoreria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracto_lineas" ADD CONSTRAINT "extracto_lineas_movimiento_id_movimientos_tesoreria_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos_tesoreria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_tesoreria" ADD CONSTRAINT "movimientos_tesoreria_cuenta_id_cuentas_tesoreria_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas_tesoreria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_tesoreria" ADD CONSTRAINT "movimientos_tesoreria_documento_id_documentos_tesoreria_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_tesoreria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "puntos_control" ADD CONSTRAINT "puntos_control_cuenta_id_cuentas_tesoreria_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas_tesoreria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "puntos_control" ADD CONSTRAINT "puntos_control_creado_por_perfiles_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."perfiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reglas_conciliacion" ADD CONSTRAINT "reglas_conciliacion_cuenta_id_cuentas_tesoreria_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas_tesoreria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reglas_conciliacion" ADD CONSTRAINT "reglas_conciliacion_cuenta_contable_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_contable_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tesoreria_imputaciones" ADD CONSTRAINT "tesoreria_imputaciones_documento_id_documentos_tesoreria_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_tesoreria"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tesoreria_imputaciones" ADD CONSTRAINT "tesoreria_imputaciones_factura_id_facturas_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."facturas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tesoreria_imputaciones" ADD CONSTRAINT "tesoreria_imputaciones_movimiento_id_movimientos_id_fk" FOREIGN KEY ("movimiento_id") REFERENCES "public"."movimientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tesoreria_imputaciones" ADD CONSTRAINT "tesoreria_imputaciones_comprobante_proveedor_id_comprobantes_proveedor_id_fk" FOREIGN KEY ("comprobante_proveedor_id") REFERENCES "public"."comprobantes_proveedor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "comprobante_prov_unico" ON "comprobantes_proveedor" USING btree ("proveedor_id","tipo","numero");--> statement-breakpoint
CREATE INDEX "comprobante_prov_pendiente" ON "comprobantes_proveedor" USING btree ("proveedor_id","vencimiento");--> statement-breakpoint
CREATE UNIQUE INDEX "documento_tesoreria_numero" ON "documentos_tesoreria" USING btree ("tipo","numero");--> statement-breakpoint
CREATE INDEX "tesoreria_cuenta_fecha" ON "movimientos_tesoreria" USING btree ("cuenta_id","fecha");--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_reversion_de_id_asientos_id_fk" FOREIGN KEY ("reversion_de_id") REFERENCES "public"."asientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_asiento_id_asientos_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proveedores" ADD CONSTRAINT "proveedores_rubro_habitual_id_rubros_id_fk" FOREIGN KEY ("rubro_habitual_id") REFERENCES "public"."rubros"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rubros" ADD CONSTRAINT "rubros_cuenta_contable_id_plan_cuentas_id_fk" FOREIGN KEY ("cuenta_contable_id") REFERENCES "public"."plan_cuentas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_solicitud_id_unique" UNIQUE("solicitud_id");--> statement-breakpoint
-- Conservar los conceptos históricos sin reutilizar sus cuentas para otros gastos.
UPDATE plan_cuentas SET codigo=CASE codigo WHEN '5.1.2' THEN '5.3.1' WHEN '5.1.3' THEN '5.3.2' WHEN '5.1.4' THEN '5.3.3' END WHERE codigo IN ('5.1.2','5.1.3','5.1.4');
--> statement-breakpoint
INSERT INTO plan_cuentas(codigo,nombre,rubro,tipo) VALUES
('1.1.6','Insumos','Activo corriente','activo'),('1.1.7','IVA crédito fiscal','Activo corriente','activo'),('1.1.8','Mercado Pago','Activo corriente','activo'),('1.1.9','Inversiones FCI','Activo corriente','activo'),
('2.1.3','Tarjeta de crédito a pagar','Pasivo corriente','pasivo'),('2.1.4','Préstamos de las socias','Pasivo corriente','pasivo'),('3.1.2','Aportes de las socias','Patrimonio neto','pn'),
('4.1.2','Otros ingresos por ventas / intereses','Ingresos','rpos'),('4.2.1','Descuentos obtenidos','Ingresos','rpos'),('4.3.1','Ingresos financieros','Ingresos financieros','rpos'),
('5.1.2','Alquileres','Gastos','rneg'),('5.1.3','Servicios','Gastos','rneg'),('5.1.4','Honorarios','Gastos','rneg'),('5.1.5','Comisiones de venta','Gastos','rneg'),('5.1.6','Fletes y envíos','Gastos','rneg'),('5.1.7','Publicidad','Gastos','rneg'),('5.1.9','Gastos varios','Gastos','rneg'),('5.2.1','Gastos bancarios','Gastos financieros','rneg'),('5.2.2','Impuesto a los débitos y créditos','Gastos financieros','rneg'),('5.2.3','Diferencias de cobro','Gastos financieros','rneg'),('5.2.4','Percepciones IIBB','Gastos financieros','rneg'),('5.2.5','Intereses y sellados','Gastos financieros','rneg') ON CONFLICT(codigo) DO NOTHING;
--> statement-breakpoint
INSERT INTO cuentas_tesoreria(nombre,tipo,cuenta_contable_id) SELECT v.nombre,v.tipo,p.id FROM (VALUES ('Caja','CAJA','1.1.1'),('BBVA Francés CC 154-027226/5','BANCO','1.1.2'),('Mercado Pago','MP','1.1.8'),('Tarjeta de crédito','TARJETA','2.1.3'),('Inversiones FCI','INVERSIONES','1.1.9')) v(nombre,tipo,codigo) JOIN plan_cuentas p ON p.codigo=v.codigo;
--> statement-breakpoint
INSERT INTO rubros(nombre,tipo,cuenta_contable_id) SELECT v.nombre,v.tipo,p.id FROM (VALUES ('Fabricación','ACTIVO','1.1.3'),('Insumos','ACTIVO','1.1.6'),('Alquiler','GASTO','5.1.2'),('Servicios','GASTO','5.1.3'),('Honorarios','GASTO','5.1.4'),('Fletes y envíos','GASTO','5.1.6'),('Publicidad','GASTO','5.1.7'),('Otros gastos','GASTO','5.1.9')) v(nombre,tipo,codigo) JOIN plan_cuentas p ON p.codigo=v.codigo ON CONFLICT(nombre) DO UPDATE SET tipo=excluded.tipo,cuenta_contable_id=excluded.cuenta_contable_id;
--> statement-breakpoint
UPDATE rubros SET cuenta_contable_id=(select id from plan_cuentas where codigo='5.1.9') WHERE cuenta_contable_id IS NULL;
ALTER TABLE rubros ALTER COLUMN cuenta_contable_id SET NOT NULL;
--> statement-breakpoint
UPDATE facturas f SET cliente_id=m.cliente_id,cliente_snapshot=m.cliente_snapshot,vence=coalesce(f.fecha_emision,f.created_at::date)+coalesce(c.plazo_dias,0),estado_cobro=CASE WHEN f.tipo_comprobante LIKE 'NC%' THEN 'no_aplica' WHEN m.medio_pago='efectivo' THEN 'cobrada' ELSE 'pendiente' END FROM movimientos m LEFT JOIN clientes c ON c.id=m.cliente_id WHERE m.id=f.movimiento_id;
UPDATE movimientos SET estado_cobro=case when medio_pago='efectivo' then 'cobrada' else 'pendiente' end where tipo in ('venta','venta_consignacion');
--> statement-breakpoint
-- Reclasificar ventas no efectivas a deudores manteniendo cada asiento histórico.
DO $$ DECLARE x record; aid uuid; deudores uuid; BEGIN
SELECT id INTO deudores FROM plan_cuentas WHERE codigo='1.1.4';
FOR x IN SELECT a.id,m.fecha,m.id mid,l.cuenta_id,l.debe FROM asientos a JOIN movimientos m ON m.id=a.movimiento_id JOIN asiento_lineas l ON l.asiento_id=a.id JOIN plan_cuentas p ON p.id=l.cuenta_id WHERE a.origen='movimiento' AND m.tipo IN ('venta','venta_consignacion') AND m.medio_pago<>'efectivo' AND p.codigo IN ('1.1.1','1.1.2') AND l.debe>0 LOOP
INSERT INTO asientos(fecha,descripcion,origen) VALUES(x.fecha,'Apertura Tesorería · reclasificación venta '||left(x.mid::text,8),'apertura_tesoreria') RETURNING id INTO aid;
INSERT INTO asiento_lineas(asiento_id,cuenta_id,debe,haber) VALUES(aid,deudores,x.debe,0),(aid,x.cuenta_id,0,x.debe);
END LOOP; END $$;
--> statement-breakpoint
INSERT INTO cc_movimientos(entidad_tipo,entidad_id,fecha,concepto,debe,haber,origen,movimiento_id)
SELECT 'cliente',m.cliente_id,m.fecha,'Venta · apertura Tesorería',coalesce(sum(i.ingreso_neto),0)*(case when m.estado_facturacion='sin_comprobante' then 1 else 1.21 end),0,'venta_credito',m.id FROM movimientos m JOIN movimiento_items i ON i.movimiento_id=m.id WHERE m.tipo IN ('venta','venta_consignacion') AND m.medio_pago NOT IN ('efectivo','credito') AND m.cliente_id IS NOT NULL AND m.estado='vigente' GROUP BY m.id;
--> statement-breakpoint
INSERT INTO comprobantes_proveedor(proveedor_id,rubro_id,tipo,numero,fecha_emision,vencimiento,periodo_devengado,neto,iva,total,origen,origen_id,asiento_id)
SELECT c.proveedor_id,r.id,'SIN_COMPROBANTE','MIG-'||left(c.id::text,12),c.fecha,c.fecha,to_char(c.fecha,'YYYY-MM'),c.total,0,c.total,'compra_insumos',c.id,(select a.id from asientos a where a.compra_id=c.id limit 1) FROM compras_insumo c JOIN rubros r ON r.nombre='Insumos' WHERE c.proveedor_id IS NOT NULL;
UPDATE comprobantes_proveedor SET sin_respaldo_fiscal=true WHERE origen='compra_insumos';
--> statement-breakpoint
INSERT INTO reglas_conciliacion(codigo,cuenta_contable_id,automatica,tope) SELECT v.codigo,p.id,true,50000 FROM (VALUES ('589','5.2.2'),('609','5.2.2'),('997','5.2.1'),('015','5.2.1'),('241','5.2.1'),('236','1.1.7'),('758','1.1.7'),('286','5.2.4'),('550','5.2.4'),('026','5.2.5'),('030','5.2.5')) v(codigo,cuenta) JOIN plan_cuentas p ON p.codigo=v.cuenta;
--> statement-breakpoint
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['cuentas_tesoreria','comprobantes_proveedor','documentos_tesoreria','tesoreria_imputaciones','movimientos_tesoreria','extracto_lineas','puntos_control','reglas_conciliacion','borradores_factura'] LOOP
EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
EXECUTE format('CREATE POLICY lectura_perfiles ON %I FOR SELECT TO authenticated USING (exists(select 1 from perfiles where id=auth.uid() and activo))',t);
END LOOP; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX proveedores_cuit_unico ON proveedores(regexp_replace(cuit,'\D','','g')) WHERE cuit IS NOT NULL AND cuit<>'';
--> statement-breakpoint
DO $$ BEGIN IF to_regclass('storage.buckets') IS NOT NULL THEN
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types) VALUES('comprobantes-proveedor','comprobantes-proveedor',false,10485760,ARRAY['application/pdf']) ON CONFLICT(id) DO NOTHING;
END IF; END $$;
--> statement-breakpoint
-- Completar las deudas históricas de compras sin duplicar el asiento original.
DO $$ DECLARE x record; aid uuid; prov uuid; ins uuid; BEGIN
SELECT id INTO prov FROM plan_cuentas WHERE codigo='2.1.1'; SELECT id INTO ins FROM plan_cuentas WHERE codigo='1.1.6';
FOR x IN SELECT a.id,c.id cid,c.fecha,l.cuenta_id,l.debe,l.haber,p.codigo FROM asientos a JOIN compras_insumo c ON c.id=a.compra_id JOIN asiento_lineas l ON l.asiento_id=a.id JOIN plan_cuentas p ON p.id=l.cuenta_id WHERE a.origen='compra' AND c.proveedor_id IS NOT NULL AND ((p.codigo IN ('1.1.1','1.1.2') AND l.haber>0) OR (p.codigo='1.1.3' AND l.debe>0)) LOOP
INSERT INTO asientos(fecha,descripcion,origen) VALUES(x.fecha,'Apertura Tesorería · compra '||left(x.cid::text,8),'apertura_tesoreria') RETURNING id INTO aid;
IF x.debe>0 THEN INSERT INTO asiento_lineas(asiento_id,cuenta_id,debe,haber) VALUES(aid,ins,x.debe,0),(aid,x.cuenta_id,0,x.debe);
ELSE INSERT INTO asiento_lineas(asiento_id,cuenta_id,debe,haber) VALUES(aid,x.cuenta_id,x.haber,0),(aid,prov,0,x.haber);END IF;
END LOOP; END $$;
--> statement-breakpoint
INSERT INTO cc_movimientos(entidad_tipo,entidad_id,fecha,concepto,debe,haber,origen,compra_id)
SELECT 'proveedor',c.proveedor_id,c.fecha,'Compra · apertura Tesorería',0,c.total,'compra_credito',c.id FROM compras_insumo c WHERE c.proveedor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cc_movimientos cc WHERE cc.compra_id=c.id AND cc.origen='compra_credito');
--> statement-breakpoint
-- El proveedor de prueba deja de aparecer en los selectores; se conserva su trazabilidad.
UPDATE proveedores SET activo=false WHERE nombre='Droguería del Sur (test cc)';
--> statement-breakpoint
ALTER TABLE costos_fijos ADD COLUMN rubro_id uuid REFERENCES rubros(id);
UPDATE costos_fijos SET rubro_id=coalesce((SELECT r.id FROM rubros r WHERE lower(r.nombre)=lower(costos_fijos.concepto) LIMIT 1),(SELECT id FROM rubros WHERE nombre='Otros gastos'));
