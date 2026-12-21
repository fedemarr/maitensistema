import { spawn } from "node:child_process";
import path from "node:path";
const cli = path.resolve("node_modules/tsx/dist/cli.mjs");
(async () => {
  const database = spawn(process.execPath, [cli, "tests/database.mts"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  database.stderr.pipe(process.stderr);
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("La base de prueba no inició en 30 segundos.")),
        30000,
      );
      database.stdout.on("data", (b) => {
        process.stdout.write(b);
        if (String(b).includes("TEST_DB_READY")) {
          clearTimeout(timeout);
          resolve();
        }
      });
      database.once("exit", (code) =>
        reject(Error("La base de prueba terminó: " + code)),
      );
    });
    for (const file of [
      "tesoreria",
      "facturacion",
      "proveedores",
      "conciliacion",
      "pdf",
      "stock",
      "consignaciones",
      "tiendanube",
      "seguimiento",
      "inicio",
      "envios",
    ]) {
      await new Promise((resolve, reject) => {
        const test = spawn(
          process.execPath,
          [cli, "--conditions=react-server", `tests/${file}.integration.mts`],
          { stdio: "inherit" },
        );
        test.on("exit", (code) =>
          code === 0 ? resolve() : reject(Error(`Falló ${file}: ${code}`)),
        );
      });
    }
    console.log("TODAS LAS PRUEBAS PASARON.");
  } finally {
    database.kill();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
