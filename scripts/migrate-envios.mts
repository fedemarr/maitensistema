import postgres from "postgres";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { importesPedido } from "../src/features/tiendanube/importes";
const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
try {
  const apply = process.argv.includes("--apply");
  if (apply) {
    const backup = JSON.parse(
      gunzipSync(
        readFileSync(readFileSync("backups/latest-pre-tesoreria.txt", "utf8")),
      ).toString(),
    );
    if (Date.now() - Date.parse(backup.createdAt) > 3600000)
      throw Error("Se requiere un respaldo de menos de una hora.");
  }
  const [cred] =
    await db`select store_id,access_token from integraciones where proveedor='tiendanube' and estado='conectado'`;
  if (!cred) throw Error("Tienda Nube no está conectada.");
  const ventas = await db<
    { id: string; origen_externo: string; estado_facturacion: string }[]
  >`select id,origen_externo,estado_facturacion from movimientos where origen='tiendanube' and estado='vigente' and origen_externo like 'tiendanube:%' order by fecha,id`;
  const plan = [];
  for (const v of ventas) {
    const id = Number(v.origen_externo.split(":")[1]);
    if (!Number.isSafeInteger(id))
      throw Error("Referencia de pedido inválida.");
    const r = await fetch(
      `https://api.tiendanube.com/v1/${cred.store_id}/orders/${id}`,
      {
        headers: {
          Authentication: `bearer ${cred.access_token}`,
          "User-Agent": "Maiten Sistema (fedenez11@gmail.com)",
        },
      },
    );
    if (!r.ok) throw Error(`No se pudo leer el pedido (HTTP ${r.status}).`);
    const order = await r.json();
    const fin = importesPedido(order);
    plan.push({
      movimientoId: v.id,
      orderId: id,
      pedido: order.number,
      envio: fin.envio,
      total: fin.total,
      pendiente: v.estado_facturacion === "pendiente",
      diferencia: fin.diferencia,
    });
  }
  mkdirSync("backups/envio-factura", { recursive: true });
  writeFileSync(
    "backups/envio-factura/plan-migracion.json",
    JSON.stringify(plan, null, 2),
  );
  console.log(
    JSON.stringify({
      ventas: plan.length,
      conEnvio: plan.filter((v) => v.envio > 0).length,
      envioPendiente:
        Math.round(
          plan.filter((v) => v.pendiente).reduce((a, v) => a + v.envio, 0) *
            100,
        ) / 100,
      plan: "backups/envio-factura/plan-migracion.json",
      aplicar: apply,
    }),
  );
  if (apply) {
    const { procesarPedido } =
      await import("../src/features/tiendanube/webhook");
    for (const v of plan) {
      const r = await procesarPedido(v.orderId, "migracion_envios");
      if (!r.ok)
        throw Error(`No se pudo migrar pedido ${v.pedido}: ${r.error}`);
      console.log(`Pedido ${v.pedido}: ${r.resultado}`);
    }
    console.log(
      "Migración de envíos terminada. No se crearon ventas históricas faltantes ni se emitieron comprobantes.",
    );
  }
} finally {
  await db.end();
}
