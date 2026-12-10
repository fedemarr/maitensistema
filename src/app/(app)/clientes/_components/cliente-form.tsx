"use client";

import { DownloadCloudIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { guardarCliente, traerDelPadron } from "@/features/clientes/actions";
import type { Cliente } from "@/features/clientes/queries";
import {
  CANALES,
  CONDICION_IVA_LABEL,
  CONDICION_PAGO_LABEL,
  DOC_TIPO_LABEL,
  PROVINCIAS,
  SOCIAS,
  TIPO_LABEL,
  condicionIvaEnum,
  condicionPagoEnum,
  cuitValido,
  docTipoEnum,
  erroresFiscales,
  fmtDoc,
  soloDigitos,
  tipoClienteEnum,
  type CondicionIva,
  type CondicionPago,
  type DocTipo,
  type TipoCliente,
} from "@/features/clientes/schema";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const NINGUNO = "__none__";

type Opcion = { value: string; label: string };

function Campo({
  label,
  hint,
  className,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <Label className="text-xs">{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Opcional() {
  return <span className="font-normal text-muted-foreground"> · opcional</span>;
}

function Desplegable({
  value,
  onChange,
  opciones,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  opciones: Opcion[];
  disabled?: boolean;
}) {
  return (
    <Select
      items={opciones}
      value={value}
      onValueChange={(v) => v != null && onChange(v)}
      disabled={disabled}
    >
      <SelectTrigger className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {opciones.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const opc = <K extends string>(keys: readonly K[], labels: Record<K, string>): Opcion[] =>
  keys.map((k) => ({ value: k, label: labels[k] }));

const conNinguno = (vals: readonly string[]): Opcion[] => [
  { value: NINGUNO, label: "—" },
  ...vals.map((v) => ({ value: v, label: v })),
];

/** Alta / edición en cinco bloques (adenda v1.4 §2). */
export function ClienteForm({ cliente }: { cliente?: Cliente }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [consultando, startConsulta] = useTransition();

  const [f, setF] = useState({
    razonSocial: cliente?.razonSocial ?? "",
    nombreFantasia: cliente?.nombreFantasia ?? "",
    tipo: (cliente?.tipo ?? "particular") as TipoCliente,
    activo: cliente?.activo ?? true,
    docTipo: (cliente?.docTipo ?? "cuit") as DocTipo,
    docNumero: cliente?.docNumero ? fmtDoc(cliente.docTipo, cliente.docNumero) : "",
    condicionIva: (cliente?.condicionIva ?? "consumidor_final") as CondicionIva,
    domCalle: cliente?.domCalle ?? "",
    domLocalidad: cliente?.domLocalidad ?? "",
    domProvincia: cliente?.domProvincia ?? "",
    domCp: cliente?.domCp ?? "",
    contactoNombre: cliente?.contactoNombre ?? "",
    contactoRol: cliente?.contactoRol ?? "",
    telefono: cliente?.telefono ?? "",
    mailContacto: cliente?.mailContacto ?? "",
    mailFacturacion: cliente?.mailFacturacion ?? "",
    direccionEntrega: cliente?.direccionEntrega ?? "",
    condicionPago: (cliente?.condicionPago ?? "contado") as CondicionPago,
    plazoDias: cliente?.plazoDias != null ? String(cliente.plazoDias) : "",
    canal: cliente?.canal ?? "",
    sociaResponsable: cliente?.sociaResponsable ?? "",
    notas: cliente?.notas ?? "",
  });
  const [padron, setPadron] = useState<{ ok: boolean; texto: string } | null>(
    cliente?.padronConsultadoEl
      ? { ok: true, texto: `Datos traídos del padrón el ${fmtDate(cliente.padronConsultadoEl)}.` }
      : null,
  );
  const [padronNuevo, setPadronNuevo] = useState(false);
  const [duplicado, setDuplicado] = useState<{ id: string; nombre: string } | null>(null);

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) =>
    setF((prev) => ({ ...prev, [k]: v }));

  const errores = useMemo(() => erroresFiscales(f), [f]);
  const ri = f.condicionIva === "responsable_inscripto";
  const nro = soloDigitos(f.docNumero);
  const cuitOk = f.docTipo === "cuit" && cuitValido(nro);

  const docHint =
    f.docTipo === "cuit"
      ? nro
        ? cuitOk
          ? "✔ CUIT válido."
          : "CUIT inválido: revisá el dígito verificador."
        : "Se valida el dígito verificador del CUIT."
      : f.docTipo === "dni"
        ? "Sin guiones ni puntos. Con DNI la factura es siempre B."
        : "Consumidor final sin identificar: solo Factura B y hasta el tope de ARCA.";

  function consultarPadron() {
    startConsulta(async () => {
      const res = await traerDelPadron(nro);
      if (!res.ok) {
        setPadron({ ok: false, texto: res.error });
        return;
      }
      const d = res.datos;
      setF((prev) => ({
        ...prev,
        razonSocial: d.razonSocial || prev.razonSocial,
        condicionIva: d.condicionIva ?? prev.condicionIva,
        domCalle: d.domCalle ?? prev.domCalle,
        domLocalidad: d.domLocalidad ?? prev.domLocalidad,
        domProvincia: d.domProvincia ?? prev.domProvincia,
        domCp: d.domCp ?? prev.domCp,
      }));
      setPadronNuevo(true);
      setPadron({
        ok: true,
        texto: `✔ Datos traídos del padrón de ARCA el ${fmtDate(new Date())}. Revisalos: todo queda editable.`,
      });
      toast.success("Padrón consultado: razón social, condición IVA y domicilio fiscal completados.");
    });
  }

  function guardar() {
    setDuplicado(null);
    startTransition(async () => {
      const res = await guardarCliente(
        {
          ...f,
          plazoDias: f.plazoDias ? Number(f.plazoDias) : null,
          padronConsultado: padronNuevo,
        },
        cliente?.id,
      );
      if (!res.ok) {
        toast.error(res.error);
        if (res.duplicado) setDuplicado(res.duplicado);
        return;
      }
      toast.success(
        cliente
          ? "Cliente guardado. El cambio queda en el historial."
          : "Cliente creado.",
      );
      router.push(`/clientes/${res.id}`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {/* 1 · Identificación */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1 · Identificación</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Campo label="Razón social *" hint="Lo que va en la factura. Para un particular: nombre y apellido.">
            <Input value={f.razonSocial} onChange={(e) => set("razonSocial", e.target.value)} maxLength={200} />
          </Campo>
          <Campo
            label={<>Nombre de fantasía<Opcional /></>}
            hint="Como lo conocen. Si queda vacío se muestra la razón social."
          >
            <Input
              value={f.nombreFantasia}
              onChange={(e) => set("nombreFantasia", e.target.value)}
              maxLength={160}
            />
          </Campo>
          <Campo label="Tipo *">
            <Desplegable
              value={f.tipo}
              onChange={(v) => set("tipo", v as TipoCliente)}
              opciones={opc(tipoClienteEnum, TIPO_LABEL)}
            />
          </Campo>
          <Campo label="Estado">
            <Desplegable
              value={f.activo ? "1" : "0"}
              onChange={(v) => set("activo", v === "1")}
              opciones={[
                { value: "1", label: "Activo" },
                { value: "0", label: "Inactivo" },
              ]}
            />
          </Campo>
        </CardContent>
      </Card>

      {/* 2 · Datos fiscales */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            2 · Datos fiscales{" "}
            <span className="text-xs font-normal text-muted-foreground">
              definen si la factura es A o B y qué datos lleva
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[14rem_1fr_auto]">
            <Campo label="Tipo de documento *">
              <Desplegable
                value={f.docTipo}
                onChange={(v) => {
                  set("docTipo", v as DocTipo);
                  if (v === "sin_doc") set("docNumero", "");
                }}
                opciones={opc(docTipoEnum, DOC_TIPO_LABEL)}
              />
            </Campo>
            <Campo label={f.docTipo === "sin_doc" ? "Número" : "Número *"} hint={docHint}>
              <Input
                value={f.docNumero}
                disabled={f.docTipo === "sin_doc"}
                inputMode="numeric"
                onChange={(e) => set("docNumero", e.target.value)}
                onBlur={() => f.docNumero && set("docNumero", fmtDoc(f.docTipo, f.docNumero))}
                aria-invalid={f.docTipo === "cuit" && !!nro && !cuitOk}
                className={cn(f.docTipo === "cuit" && nro && !cuitOk && "border-destructive")}
              />
            </Campo>
            <Campo label={<>&nbsp;</>} hint="Usa el certificado del sistema.">
              <Button
                type="button"
                variant="outline"
                disabled={!cuitOk || consultando}
                onClick={consultarPadron}
                title={cuitOk ? undefined : "Necesita un CUIT válido"}
              >
                <DownloadCloudIcon className="size-4" />
                {consultando ? "Consultando…" : "Traer del padrón de ARCA"}
              </Button>
            </Campo>
          </div>

          <Campo
            label="Condición frente al IVA *"
            hint={
              ri
                ? "Responsable Inscripto → Factura A con IVA discriminado. Requiere CUIT y domicilio fiscal."
                : "→ Factura B."
            }
          >
            <Desplegable
              value={f.condicionIva}
              onChange={(v) => set("condicionIva", v as CondicionIva)}
              opciones={opc(condicionIvaEnum, CONDICION_IVA_LABEL)}
            />
          </Campo>

          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_6rem]">
            <Campo label={ri ? "Domicilio fiscal (calle y número) *" : <>Domicilio fiscal<Opcional /></>}>
              <Input value={f.domCalle} onChange={(e) => set("domCalle", e.target.value)} />
            </Campo>
            <Campo label="Localidad">
              <Input value={f.domLocalidad} onChange={(e) => set("domLocalidad", e.target.value)} />
            </Campo>
            <Campo label="Provincia">
              <Desplegable
                value={f.domProvincia || NINGUNO}
                onChange={(v) => set("domProvincia", v === NINGUNO ? "" : v)}
                opciones={conNinguno(
                  f.domProvincia && !(PROVINCIAS as readonly string[]).includes(f.domProvincia)
                    ? [...PROVINCIAS, f.domProvincia]
                    : PROVINCIAS,
                )}
              />
            </Campo>
            <Campo label="CP">
              <Input value={f.domCp} onChange={(e) => set("domCp", e.target.value)} maxLength={10} />
            </Campo>
          </div>

          {padron ? (
            <p className={cn("text-xs", padron.ok ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
              {padron.texto}
            </p>
          ) : null}

          {errores.length ? (
            <ul className="space-y-0.5 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {errores.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          ) : null}
          {duplicado ? (
            <p className="text-xs">
              <Link href={`/clientes/${duplicado.id}`} className="font-medium underline">
                Abrir {duplicado.nombre}
              </Link>{" "}
              <span className="text-muted-foreground">(ya tiene ese documento)</span>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {/* 3 · Contacto */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">3 · Contacto</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Campo label="Persona de contacto">
            <Input value={f.contactoNombre} onChange={(e) => set("contactoNombre", e.target.value)} />
          </Campo>
          <Campo label="Rol">
            <Input
              value={f.contactoRol}
              onChange={(e) => set("contactoRol", e.target.value)}
              placeholder="Dueño, encargado de compras…"
            />
          </Campo>
          <Campo label="Teléfono / WhatsApp">
            <Input value={f.telefono} onChange={(e) => set("telefono", e.target.value)} inputMode="tel" />
          </Campo>
          <Campo label="Mail de contacto">
            <Input
              type="email"
              value={f.mailContacto}
              onChange={(e) => set("mailContacto", e.target.value)}
            />
          </Campo>
          <Campo
            label={<>Mail de facturación<span className="font-normal text-muted-foreground"> · si es distinto</span></>}
            hint='Si queda vacío, la factura va al mail de contacto. Sin ninguno de los dos, el comprobante queda "Sin mail".'
          >
            <Input
              type="email"
              value={f.mailFacturacion}
              onChange={(e) => set("mailFacturacion", e.target.value)}
            />
          </Campo>
          <Campo label={<>Dirección de entrega<span className="font-normal text-muted-foreground"> · si difiere de la fiscal</span></>}>
            <Input value={f.direccionEntrega} onChange={(e) => set("direccionEntrega", e.target.value)} />
          </Campo>
        </CardContent>
      </Card>

      {/* 4 · Condición comercial */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            4 · Condición comercial{" "}
            <span className="text-xs font-normal text-muted-foreground">
              solo informativo: el sistema avisa, no bloquea
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo label="Condición de pago">
              <Desplegable
                value={f.condicionPago}
                onChange={(v) => {
                  set("condicionPago", v as CondicionPago);
                  if (v !== "cta_cte") set("plazoDias", "");
                }}
                opciones={opc(condicionPagoEnum, CONDICION_PAGO_LABEL)}
              />
            </Campo>
            <Campo
              label={<>Plazo (días)<span className="font-normal text-muted-foreground"> · si es cuenta corriente</span></>}
              hint="Con esto la cuenta corriente marca qué está vencido."
            >
              <Input
                type="number"
                min={0}
                max={365}
                value={f.plazoDias}
                disabled={f.condicionPago !== "cta_cte"}
                onChange={(e) => set("plazoDias", e.target.value)}
              />
            </Campo>
            <Campo label={<>Canal / cómo nos conoció<Opcional /></>}>
              <Desplegable
                value={f.canal || NINGUNO}
                onChange={(v) => set("canal", v === NINGUNO ? "" : v)}
                opciones={conNinguno(
                  f.canal && !(CANALES as readonly string[]).includes(f.canal) ? [...CANALES, f.canal] : CANALES,
                )}
              />
            </Campo>
            <Campo label={<>Socia responsable<Opcional /></>}>
              <Desplegable
                value={f.sociaResponsable || NINGUNO}
                onChange={(v) => set("sociaResponsable", v === NINGUNO ? "" : v)}
                opciones={conNinguno(SOCIAS)}
              />
            </Campo>
          </div>
          <p className="text-xs text-muted-foreground">
            Qué <b>no</b> va acá por ahora: lista de precios por cliente, descuento habitual y
            límite de crédito. El precio se sigue cargando a mano en cada venta.
          </p>
        </CardContent>
      </Card>

      {/* 5 · Notas */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">5 · Notas</CardTitle>
        </CardHeader>
        <CardContent>
          <Textarea
            rows={3}
            value={f.notas}
            onChange={(e) => set("notas", e.target.value)}
            placeholder="Horarios, preferencias de entrega, etc."
          />
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          onClick={() => router.push(cliente ? `/clientes/${cliente.id}` : "/clientes")}
          disabled={pending}
        >
          Cancelar
        </Button>
        <Button
          onClick={guardar}
          disabled={pending || errores.length > 0}
          title={errores.join(" ") || undefined}
        >
          {pending ? "Guardando…" : cliente ? "Guardar cambios" : "Crear cliente"}
        </Button>
      </div>
    </div>
  );
}
