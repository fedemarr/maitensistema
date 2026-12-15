"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Campo, Elegir, Tarjeta } from "@/components/gestion/primitives";
import { ProvinciaLocalidad } from "@/components/gestion/provincia-localidad";
import {
  guardarProveedor,
  maestrosProveedor,
} from "@/features/proveedores/actions";
import { traerDelPadron } from "@/features/clientes/actions";
import type { Proveedor } from "@/features/proveedores/queries";
import type { ProveedorInput } from "@/features/proveedores/schema";
export function ProveedorForm({ proveedor: p }: { proveedor?: Proveedor }) {
  const router = useRouter(),
    [pending, start] = useTransition(),
    [maestros, setMaestros] = useState<Awaited<
      ReturnType<typeof maestrosProveedor>
    > | null>(null);
  const [f, setF] = useState<ProveedorInput>({
    nombre: p?.nombre ?? "",
    nombreFantasia: p?.nombreFantasia ?? "",
    cuit: p?.cuit ?? "",
    condicionIva:
      (p?.condicionIva as ProveedorInput["condicionIva"]) ??
      "responsable_inscripto",
    domicilio: p?.domicilio ?? "",
    provincia: p?.provincia ?? "",
    localidad: p?.localidad ?? "",
    contactoNombre: p?.contactoNombre ?? "",
    contactoRol: p?.contactoRol ?? "",
    email: p?.email ?? "",
    mailPago: p?.mailPago ?? "",
    telefono: p?.telefono ?? "",
    rubroHabitualId: p?.rubroHabitualId ?? "",
    plazoDias: p?.plazoDias ?? 0,
    formaPago: (p?.formaPago as ProveedorInput["formaPago"]) ?? "transferencia",
    socia: p?.socia ?? "",
    cbu: p?.cbu ?? "",
    alias: p?.alias ?? "",
    banco: p?.banco ?? "",
    titular: p?.titular ?? "",
    notas: p?.notas ?? "",
  });
  useEffect(() => {
    maestrosProveedor()
      .then(setMaestros)
      .catch(() => toast.error("No se pudieron cargar los rubros."));
  }, []);
  const fields = (items: [keyof ProveedorInput, string][]) =>
    items.map(([k, l]) => (
      <Campo key={k} label={l}>
        <Input
          value={String(f[k] ?? "")}
          onChange={(e) => setF({ ...f, [k]: e.target.value })}
          required={k === "nombre" || k === "cuit"}
        />
      </Campo>
    ));
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await guardarProveedor(f, p?.id);
          if (!r.ok) {
            toast.error(r.error);
            return;
          }
          toast.success("Proveedor guardado.");
          router.push(`/proveedores/${r.id}`);
          router.refresh();
        });
      }}
    >
      <Tarjeta>
        <h2 className="mb-4 font-semibold">Identificación</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields([
            ["nombre", "Razón social *"],
            ["nombreFantasia", "Nombre de fantasía"],
          ])}
        </div>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-4 font-semibold">Datos fiscales</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields([["cuit", "CUIT *"]])}
          <div className="self-end">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await traerDelPadron(f.cuit);
                  if (!r.ok) {
                    toast.error(r.error);
                    return;
                  }
                  setF({
                    ...f,
                    nombre: r.datos.razonSocial,
                    condicionIva: [
                      "responsable_inscripto",
                      "monotributo",
                      "exento",
                    ].includes(r.datos.condicionIva ?? "")
                      ? (r.datos.condicionIva as ProveedorInput["condicionIva"])
                      : f.condicionIva,
                    domicilio: [
                      r.datos.domCalle,
                      r.datos.domLocalidad,
                      r.datos.domProvincia,
                      r.datos.domCp,
                    ]
                      .filter(Boolean)
                      .join(", "),
                    provincia: r.datos.domProvincia ?? f.provincia,
                    localidad: r.datos.domLocalidad ?? f.localidad,
                  });
                  toast.success("Datos traídos de ARCA.");
                })
              }
            >
              Traer del padrón de ARCA
            </Button>
          </div>
          <Campo label="Condición frente al IVA">
            <Elegir
              value={f.condicionIva}
              onChange={(e) =>
                setF({
                  ...f,
                  condicionIva: e.target
                    .value as ProveedorInput["condicionIva"],
                })
              }
            >
              <option value="responsable_inscripto">
                Responsable inscripto → Factura A
              </option>
              <option value="monotributo">Monotributista → Factura C</option>
              <option value="exento">Exento</option>
            </Elegir>
          </Campo>
          {fields([["domicilio", "Domicilio fiscal"]])}
          <ProvinciaLocalidad
            provincia={f.provincia ?? ""}
            localidad={f.localidad ?? ""}
            onChange={(v) => setF({ ...f, provincia: v.provincia, localidad: v.localidad })}
          />
        </div>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-4 font-semibold">Contacto</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields([
            ["contactoNombre", "Persona de contacto"],
            ["contactoRol", "Rol"],
            ["telefono", "Teléfono / WhatsApp"],
            ["email", "Mail de contacto"],
            [
              "mailPago",
              "Mail para orden de pago (usa contacto si está vacío)",
            ],
          ])}
        </div>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-4 font-semibold">
          Condición comercial y datos para pagar
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo label="Concepto habitual">
            <Elegir
              value={f.rubroHabitualId ?? ""}
              onChange={(e) => setF({ ...f, rubroHabitualId: e.target.value })}
            >
              <option value="">Elegir concepto…</option>
              {maestros?.rubros
                .filter((r) => r.activo)
                .map((r) => (
                  <option value={r.id} key={r.id}>
                    {r.nombre} ·{" "}
                    {
                      maestros.plan.find((c) => c.id === r.cuentaContableId)
                        ?.codigo
                    }
                  </option>
                ))}
            </Elegir>
          </Campo>
          <Campo label="Plazo de pago (días, 0 = contado)">
            <Input
              inputMode="numeric"
              value={f.plazoDias}
              onChange={(e) =>
                setF({ ...f, plazoDias: Number(e.target.value) })
              }
            />
          </Campo>
          <Campo label="Forma de pago habitual">
            <Elegir
              value={f.formaPago}
              onChange={(e) =>
                setF({
                  ...f,
                  formaPago: e.target.value as ProveedorInput["formaPago"],
                })
              }
            >
              <option value="transferencia">Transferencia</option>
              <option value="efectivo">Efectivo</option>
              <option value="mercado_pago">Mercado Pago</option>
            </Elegir>
          </Campo>
          {fields([
            ["socia", "Socia que lo gestiona"],
            ["cbu", "CBU (22 dígitos)"],
            ["alias", "Alias"],
            ["banco", "Banco"],
            ["titular", "Titular de la cuenta"],
          ])}
        </div>
        {f.titular && f.titular.toLowerCase() !== f.nombre.toLowerCase() && (
          <p className="mt-3 text-sm text-amber-700">
            El titular difiere de la razón social. Verificar antes de
            transferir.
          </p>
        )}
      </Tarjeta>
      <Campo label="Notas">
        <Input
          value={f.notas ?? ""}
          onChange={(e) => setF({ ...f, notas: e.target.value })}
        />
      </Campo>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar proveedor"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => router.push("/proveedores")}
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}
