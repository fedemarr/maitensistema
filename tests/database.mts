import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { readFileSync } from "node:fs";
const pg = await PGlite.create();
await pg.exec(
  `create role authenticated;create schema auth;create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;`,
);
await pg.exec(
  readFileSync("tests/fixtures/pre-tesoreria.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
// Baseline plan before v1.9. No live data or external service is touched.
await pg.exec(
  `insert into plan_cuentas(codigo,nombre,rubro,tipo) values ('1.1.1','Caja','Activo','activo'),('1.1.2','Banco','Activo','activo'),('1.1.3','Mercadería','Activo','activo'),('1.1.4','Deudores','Activo','activo'),('1.1.5','Consignación','Activo','activo'),('2.1.1','Proveedores','Pasivo','pasivo'),('2.1.2','IVA débito','Pasivo','pasivo'),('3.1.1','Capital','PN','pn'),('4.1.1','Ventas','Ingresos','rpos'),('5.1.1','CMV','Gastos','rneg'),('5.1.2','Operativos','Gastos','rneg'),('5.1.3','Fabricación','Gastos','rneg'),('5.1.4','Pérdida','Gastos','rneg')`,
);
await pg.exec(
  readFileSync("drizzle/0013_tesoreria_facturacion.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
await pg.exec(`DO $$ DECLARE p uuid; c uuid; r uuid; BEGIN
SELECT id INTO r FROM rubros WHERE nombre='Insumos';
INSERT INTO proveedores(nombre) VALUES('TEST MIG FIFO') RETURNING id INTO p;
INSERT INTO compras_insumo(proveedor_id,total,medio_pago) VALUES(p,50000,'credito') RETURNING id INTO c;
INSERT INTO comprobantes_proveedor(proveedor_id,rubro_id,tipo,numero,fecha_emision,vencimiento,periodo_devengado,total,neto,origen,origen_id) VALUES(p,r,'SIN_COMPROBANTE','MIG-TEST-FIFO',current_date-10,current_date-5,to_char(current_date,'YYYY-MM'),50000,50000,'compra_insumos',c);
INSERT INTO cc_movimientos(entidad_tipo,entidad_id,concepto,origen,debe,haber,compra_id) VALUES('proveedor',p,'Compra de prueba','compra_credito',0,50000,c),('proveedor',p,'Pago anterior','pago',40000,0,null);
INSERT INTO proveedores(nombre) VALUES('TEST MIG ANTICIPO') RETURNING id INTO p;
INSERT INTO cc_movimientos(entidad_tipo,entidad_id,concepto,origen,debe,haber) VALUES('proveedor',p,'Anticipo anterior','pago',5000,0);
END $$;`);
await pg.exec(
  readFileSync("drizzle/0014_stock_v111.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
await pg.exec(
  readFileSync("drizzle/0015_consignaciones_v112.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
await pg.exec(
  readFileSync("drizzle/0016_pedidos_tiendanube.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
await pg.exec(
  readFileSync("drizzle/0017_seguimiento_comercial.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
await pg.exec(
  readFileSync("drizzle/0018_inicio_vistos.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
await pg.exec(
  readFileSync("drizzle/0019_envio_factura.sql", "utf8").replaceAll(
    "--> statement-breakpoint",
    "",
  ),
);
console.log("MIGRACIÓN: OK");
const server = new PGLiteSocketServer({
  db: pg,
  host: "127.0.0.1",
  port: 54329,
  maxConnections: 25,
});
await server.start();
console.log("TEST_DB_READY");
process.on("SIGINT", async () => {
  await server.stop();
  await pg.close();
  process.exit();
});
