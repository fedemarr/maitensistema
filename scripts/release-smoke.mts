import { createClient } from "@supabase/supabase-js";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { chromium } from "playwright";
import postgres from "postgres";
import { mkdirSync, writeFileSync } from "node:fs";
const base = "https://maitensistema.vercel.app",
  url = process.env.NEXT_PUBLIC_SUPABASE_URL!,
  anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  }),
  db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const jar: { name: string; value: string; options: CookieOptions }[] = [];
const auth = createServerClient(url, anon, {
  cookies: {
    getAll: () => jar,
    setAll: (c) => {
      for (const cookie of c) {
        const i = jar.findIndex((v) => v.name === cookie.name);
        if (i >= 0) jar[i] = cookie;
        else jar.push(cookie);
      }
    },
  },
});
try {
  const [perfil] = await db<
    { id: string }[]
  >`select id from perfiles where rol='admin' and activo order by created_at limit 1`;
  if (!perfil) throw Error("No hay un administrador activo para verificar.");
  const { data: user, error: userError } = await admin.auth.admin.getUserById(
    perfil.id,
  );
  if (userError || !user.user?.email)
    throw Error("No se pudo verificar el administrador existente.");
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: user.user.email,
  });
  if (linkError) throw Error("No se pudo preparar la sesión de verificación.");
  const { error: sessionError } = await auth.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties.hashed_token,
  });
  if (sessionError)
    throw Error("No se pudo iniciar la sesión temporal de verificación.");
  browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await ctx.addCookies(
    jar.map((c) => ({
      name: c.name,
      value: c.value,
      url: base,
      httpOnly: c.options.httpOnly ?? false,
      secure: true,
      sameSite: "Lax" as const,
    })),
  );
  const page = await ctx.newPage(),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const routes = [
    "/",
    "/tesoreria",
    "/facturacion",
    "/proveedores",
    "/movimientos",
    "/stock",
    "/finanzas",
    "/finanzas/resultados",
    "/finanzas/iva",
    "/reportes",
    "/config/rubros",
    "/config/reglas-conciliacion",
    "/costos-fijos",
  ];
  mkdirSync("backups/production-smoke", { recursive: true });
  for (const route of routes) {
    const response = await page.goto(base + route, {
      waitUntil: "networkidle",
      timeout: 60000,
    });
    if (response?.status() !== 200 || new URL(page.url()).pathname === "/login")
      throw Error(
        "Falló la ruta " + route + " (HTTP " + response?.status() + ").",
      );
    if (!(await page.locator("h1").count()))
      throw Error("Falta el contenido de " + route);
    console.log("OK", route);
    if (route === "/tesoreria" || route === "/facturacion")
      await page.screenshot({
        path: "backups/production-smoke/" + route.slice(1) + ".png",
        fullPage: true,
      });
  }
  await page.goto(base + "/facturacion", { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: "Nueva factura", exact: true })
    .click();
  await page.getByRole("dialog").waitFor();
  await page
    .getByPlaceholder("Descripción (ej.: Flete)")
    .fill("Verificación visual, sin emitir");
  await page.getByLabel("Con IVA / u", { exact: true }).fill("1234567,5");
  if (
    (await page.getByLabel("Con IVA / u", { exact: true }).inputValue()) !==
    "1.234.567,5"
  )
    throw Error("El formato monetario no coincide.");
  await page.setViewportSize({ width: 390, height: 844 });
  if ((await page.evaluate(() => document.documentElement.scrollWidth)) > 390)
    throw Error("Hay desbordamiento en móvil.");
  await page.screenshot({
    path: "backups/production-smoke/factura-mobile.png",
    fullPage: true,
  });
  const facturas = await db<
    { id: string }[]
  >`select id from facturas order by created_at desc limit 2`;
  for (const f of facturas) {
    const pdf = await ctx.request.get(base + "/api/facturas/" + f.id + "/pdf");
    if (
      pdf.status() !== 200 ||
      !pdf.headers()["content-type"]?.includes("application/pdf")
    )
      throw Error("Falló un PDF existente.");
    console.log("OK PDF existente");
  }
  if (errors.length)
    throw Error("Se detectaron " + errors.length + " errores en el navegador.");
  writeFileSync(
    "backups/production-smoke/result.json",
    JSON.stringify(
      {
        fecha: new Date().toISOString(),
        base,
        rutas: routes,
        pdf: facturas.length,
        mobile: true,
        errores: errors.length,
      },
      null,
      2,
    ),
  );
  console.log(
    "VERIFICACIÓN EN PRODUCCIÓN: OK. No se emitieron comprobantes ni se registraron operaciones.",
  );
} finally {
  await browser?.close();
  await auth.auth.signOut({ scope: "local" });
  await db.end();
}
