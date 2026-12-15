"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Campo, Elegir } from "@/components/gestion/primitives";
import { ProvinciaLocalidad } from "@/components/gestion/provincia-localidad";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { traerDelPadron } from "@/features/clientes/actions";
import {
  CONDICION_IVA_LABEL,
  condicionIvaEnum,
  TIPO_LABEL,
  type CondicionIva,
  type TipoCliente,
} from "@/features/clientes/schema";
import { hoyStock } from "@/features/stock/schema";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

import {
  buscarDuplicados,
  cambiarEtapa,
  convertirEnCliente,
  crearProspecto,
  editarProspecto,
  marcarHecha,
  nuevaAccion,
} from "../actions";
import type { Duplicado } from "../lib/ops";
import {
  CAMINO_LABEL,
  CAMINOS_CONVERSION,
  CANALES,
  ETAPA,
  ETAPAS,
  ETAPAS_ALTA,
  esActivo,
  MOTIVOS_PERDIDA,
  TIPO_ACCION_LABEL,
  TIPOS_ACCION_MANUAL,
  TIPOS_PROSPECTO,
  type AccionVista,
  type CaminoConversion,
  type Etapa,
  type Etiqueta,
  type ProspectoVista,
  type TipoAccion,
} from "../schema";

export type Responsable = { id: string; nombre: string };
export type VentaVinculable = {
  id: string;
  fecha: string;
  observaciones: string | null;
  cliente: string | null;
  neto: number;
};

export const diasA = (fecha: string, hoy: string) =>
  Math.round((Date.parse(`${fecha}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`)) / 86_400_000);

export function PillEtiqueta({ e }: { e: Etiqueta | undefined }) {
  if (!e) return null;
  return (
    <span
      className="mr-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium text-white"
      style={{ background: e.color }}
    >
      {e.nombre}
    </span>
  );
}

export function PillEtapa({ etapa }: { etapa: Etapa }) {
  const c =
    etapa === "PRIMERA_COMPRA"
      ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
      : etapa === "PERDIDO"
        ? "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200"
        : etapa === "PROSPECTO"
          ? "bg-muted text-muted-foreground"
          : "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c}`}>{ETAPA[etapa].nombre}</span>;
}

/** Próxima acción con color: rojo vencida, ámbar hoy. */
export function Proxima({ a, hoy }: { a: AccionVista | null; hoy: string }) {
  if (!a) return <span className="text-xs text-muted-foreground">sin próxima acción</span>;
  const d = diasA(a.fecha, hoy);
  const c =
    d < 0
      ? "text-red-700 dark:text-red-400 font-semibold"
      : d === 0
        ? "text-amber-700 dark:text-amber-400 font-semibold"
        : "";
  return (
    <span className={`text-xs ${c}`}>
      ⏰ {TIPO_ACCION_LABEL[a.tipo]} · {fmtDate(a.fecha)}
      {d < 0 ? " · vencida" : d === 0 ? " · hoy" : ""}
    </span>
  );
}

function ProximaCampos({
  tipo,
  fecha,
  nota,
  onChange,
  opcional,
}: {
  tipo: TipoAccion | "";
  fecha: string;
  nota?: string;
  onChange: (v: { tipo: TipoAccion | ""; fecha: string; nota?: string }) => void;
  opcional?: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_150px]">
      <Elegir
        value={tipo}
        onChange={(e) => onChange({ tipo: e.target.value as TipoAccion | "", fecha, nota })}
      >
        {opcional && <option value="">— ninguna —</option>}
        {TIPOS_ACCION_MANUAL.map((t) => (
          <option key={t} value={t}>
            {TIPO_ACCION_LABEL[t]}
          </option>
        ))}
      </Elegir>
      <Input type="date" value={fecha} onChange={(e) => onChange({ tipo, fecha: e.target.value, nota })} />
      {nota !== undefined && (
        <Input
          className="sm:col-span-2"
          placeholder="qué hay que hacer (opcional)"
          value={nota}
          onChange={(e) => onChange({ tipo, fecha, nota: e.target.value })}
        />
      )}
    </div>
  );
}

/* ── Alta / edición ── */

type Datos = {
  nombre: string;
  tipo: TipoCliente;
  contacto: string;
  telefono: string;
  mail: string;
  instagram: string;
  direccion: string;
  provincia: string;
  localidad: string;
  canal: string;
  responsableId: string;
  notas: string;
  etiquetas: number[];
};

export function ProspectoDialog({
  prospecto,
  etiquetas,
  responsables,
  usuarioId,
  onClose,
  onDone,
}: {
  prospecto?: ProspectoVista;
  etiquetas: Etiqueta[];
  responsables: Responsable[];
  usuarioId: string;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const hoy = hoyStock();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [d, setD] = useState<Datos>({
    nombre: prospecto?.nombre ?? "",
    tipo: prospecto?.tipo ?? "pet_shop",
    contacto: prospecto?.contacto ?? "",
    telefono: prospecto?.telefono ?? "",
    mail: prospecto?.mail ?? "",
    instagram: prospecto?.instagram ?? "",
    direccion: prospecto?.direccion ?? "",
    provincia: prospecto?.provincia ?? "",
    localidad: prospecto?.localidad ?? "",
    canal: prospecto?.canal ?? "",
    responsableId: prospecto?.responsableId ?? usuarioId,
    notas: prospecto?.notas ?? "",
    etiquetas: prospecto?.etiquetas ?? [],
  });
  const [etapa, setEtapa] = useState<(typeof ETAPAS_ALTA)[number]>("PROSPECTO");
  const [historia, setHistoria] = useState("");
  const [prox, setProx] = useState<{ tipo: TipoAccion | ""; fecha: string; nota?: string }>({
    tipo: "LLAMADA",
    fecha: hoy,
    nota: "",
  });
  const [dups, setDups] = useState<Duplicado[]>([]);
  const [confirma, setConfirma] = useState(false);
  const set = (p: Partial<Datos>) => setD((x) => ({ ...x, ...p }));

  const revisarDuplicados = () => {
    if (prospecto || (!d.nombre.trim() && !d.instagram.trim())) return;
    buscarDuplicados(d.nombre, d.instagram).then(setDups).catch(() => {});
  };

  const toggleEtq = (id: number) =>
    set({
      etiquetas: d.etiquetas.includes(id)
        ? d.etiquetas.filter((x) => x !== id)
        : d.etiquetas.length >= 2
          ? d.etiquetas
          : [...d.etiquetas, id],
    });

  const guardar = () =>
    start(async () => {
      const base = { ...d, responsableId: d.responsableId || null };
      if (prospecto) {
        const r = await editarProspecto(prospecto.id, base);
        if (!r.ok) return void toast.error(r.error);
        toast.success("Datos guardados");
        router.refresh();
        return onDone(prospecto.id);
      }
      if (!prox.tipo) return void toast.error("Falta la próxima acción.");
      const r = await crearProspecto({
        ...base,
        etapa,
        historia: historia || null,
        proxima: { tipo: prox.tipo, fecha: prox.fecha, nota: prox.nota || null },
        confirmaDuplicado: confirma,
      });
      if (!r.ok) {
        if ("duplicados" in r && r.duplicados) setDups(r.duplicados);
        return void toast.error(r.error);
      }
      toast.success(`${d.nombre} registrado en ${ETAPA[etapa].nombre}`);
      router.refresh();
      onDone(r.id);
    });

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-xl">
            {prospecto ? `Editar · ${prospecto.nombre}` : "Nuevo prospecto"}
          </DialogTitle>
          <DialogDescription>
            Los mismos datos viajan a Clientes cuando hace su primera compra.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Nombre *">
            <Input
              value={d.nombre}
              onChange={(e) => set({ nombre: e.target.value })}
              onBlur={revisarDuplicados}
              placeholder="veterinaria, pet shop, persona…"
            />
          </Campo>
          <Campo label="Tipo">
            <Elegir value={d.tipo} onChange={(e) => set({ tipo: e.target.value as TipoCliente })}>
              {TIPOS_PROSPECTO.map((t) => (
                <option key={t} value={t}>
                  {TIPO_LABEL[t]}
                </option>
              ))}
            </Elegir>
          </Campo>
          <Campo label="Contacto">
            <Input value={d.contacto} onChange={(e) => set({ contacto: e.target.value })} />
          </Campo>
          <Campo label="Teléfono">
            <Input value={d.telefono} onChange={(e) => set({ telefono: e.target.value })} />
          </Campo>
          <Campo label="Mail">
            <Input type="email" value={d.mail} onChange={(e) => set({ mail: e.target.value })} />
          </Campo>
          <Campo label="Instagram">
            <Input
              value={d.instagram}
              placeholder="@cuenta"
              onChange={(e) => set({ instagram: e.target.value })}
              onBlur={revisarDuplicados}
            />
          </Campo>
          <div className="sm:col-span-2">
            <Campo label="Dirección">
              <Input value={d.direccion} onChange={(e) => set({ direccion: e.target.value })} />
            </Campo>
          </div>
          <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
            <ProvinciaLocalidad
              provincia={d.provincia}
              localidad={d.localidad}
              onChange={(v) => set({ provincia: v.provincia, localidad: v.localidad })}
            />
          </div>
          <Campo label="Cómo llegó (canal)">
            <Elegir value={d.canal} onChange={(e) => set({ canal: e.target.value })}>
              <option value="">—</option>
              {CANALES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Elegir>
          </Campo>
          <Campo label="Responsable">
            <Elegir value={d.responsableId} onChange={(e) => set({ responsableId: e.target.value })}>
              <option value="">—</option>
              {responsables.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nombre}
                </option>
              ))}
            </Elegir>
          </Campo>
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-sm font-medium">
              Etiquetas <span className="font-normal text-muted-foreground">(hasta dos)</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {etiquetas.map((e) => {
                const on = d.etiquetas.includes(e.id);
                return (
                  <button
                    type="button"
                    key={e.id}
                    onClick={() => toggleEtq(e.id)}
                    className={`rounded-full border-2 px-3 py-1 text-xs font-medium ${on ? "text-white" : "bg-background"}`}
                    style={{ borderColor: e.color, background: on ? e.color : undefined }}
                  >
                    {e.nombre}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="sm:col-span-2">
            <Campo label="Notas">
              <Textarea rows={2} value={d.notas} onChange={(e) => set({ notas: e.target.value })} />
            </Campo>
          </div>
        </div>

        {!prospecto && (
          <div className="space-y-3 rounded-lg border p-3">
            <div>
              <p className="mb-1.5 text-sm font-medium">Etapa actual</p>
              <div className="flex flex-wrap gap-1.5">
                {ETAPAS_ALTA.map((e) => (
                  <button
                    type="button"
                    key={e}
                    title={ETAPA[e].desc}
                    onClick={() => setEtapa(e)}
                    className={`rounded-lg border px-3 py-1.5 text-sm ${etapa === e ? "border-primary bg-primary text-primary-foreground" : ""}`}
                  >
                    {ETAPA[e].nombre}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Si ya veníamos hablando, registralo directamente en la etapa en que está.
              </p>
            </div>
            {etapa !== "PROSPECTO" && (
              <Campo label="Qué pasó hasta ahora">
                <Input
                  value={historia}
                  placeholder="ej.: la visitamos en la feria, le dejamos 2 cremas"
                  onChange={(e) => setHistoria(e.target.value)}
                />
              </Campo>
            )}
            <div>
              <p className="mb-1.5 text-sm font-medium">Próxima acción *</p>
              <ProximaCampos {...prox} onChange={setProx} />
            </div>
          </div>
        )}

        {dups.length > 0 && !prospecto && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            ⚠️ Puede que ya exista:{" "}
            {dups.map((x, i) => (
              <span key={i}>
                {i > 0 && " · "}
                {x.clienteId ? (
                  <Link className="font-semibold underline" href={`/clientes/${x.clienteId}`} target="_blank">
                    {x.nombre} (en Clientes)
                  </Link>
                ) : (
                  <Link className="font-semibold underline" href={`/seguimiento?p=${x.prospectoId}`} target="_blank">
                    {x.nombre} (en Seguimiento)
                  </Link>
                )}
              </span>
            ))}
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={confirma} onChange={(e) => setConfirma(e.target.checked)} />
              No es el mismo: crearlo igual
            </label>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={pending || !d.nombre.trim()}>
            {pending ? "Guardando…" : "Guardar"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ── Cambio de etapa ── */

export function EtapaDialog({
  prospecto,
  etapa,
  onClose,
}: {
  prospecto: ProspectoVista;
  etapa: Exclude<Etapa, "PRIMERA_COMPRA">;
  onClose: () => void;
}) {
  const router = useRouter();
  const hoy = hoyStock();
  const [pending, start] = useTransition();
  const [nota, setNota] = useState("");
  const [motivo, setMotivo] = useState<(typeof MOTIVOS_PERDIDA)[number]>("Precio");
  const [prox, setProx] = useState<{ tipo: TipoAccion | ""; fecha: string }>({
    tipo: "SEGUIMIENTO",
    fecha: hoy,
  });
  const perdido = etapa === "PERDIDO";
  const ok = () =>
    start(async () => {
      if (!perdido && !prox.tipo) return void toast.error("Falta la próxima acción.");
      const r = await cambiarEtapa({
        prospectoId: prospecto.id,
        etapa,
        nota: nota || null,
        motivo: perdido ? motivo : undefined,
        proxima: !perdido && prox.tipo ? { tipo: prox.tipo, fecha: prox.fecha } : undefined,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Etapa: ${ETAPA[etapa].nombre}`);
      router.refresh();
      onClose();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cambiar etapa · {prospecto.nombre}</DialogTitle>
          <DialogDescription>
            {ETAPA[prospecto.etapa].nombre} → <b>{ETAPA[etapa].nombre}</b>
          </DialogDescription>
        </DialogHeader>
        {perdido && (
          <Campo label="Motivo">
            <Elegir value={motivo} onChange={(e) => setMotivo(e.target.value as typeof motivo)}>
              {MOTIVOS_PERDIDA.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Elegir>
          </Campo>
        )}
        <Campo label="Qué pasó (opcional)">
          <Input value={nota} placeholder="ej.: le dejamos 2 cremas y 1 shampoo" onChange={(e) => setNota(e.target.value)} />
        </Campo>
        {!perdido && (
          <div>
            <p className="mb-1.5 text-sm font-medium">Próxima acción</p>
            <ProximaCampos {...prox} onChange={(v) => setProx({ tipo: v.tipo, fecha: v.fecha })} />
            <p className="mt-1 text-xs text-muted-foreground">La pendiente anterior se da por hecha.</p>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={ok} disabled={pending}>
            Cambiar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ── Acciones ── */

export function AccionDialog({ prospecto, onClose }: { prospecto: ProspectoVista; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [tipo, setTipo] = useState<TipoAccion>("SEGUIMIENTO");
  const [fecha, setFecha] = useState(hoyStock());
  const [nota, setNota] = useState("");
  const [hecha, setHecha] = useState(false);
  const ok = () =>
    start(async () => {
      const r = await nuevaAccion({ prospectoId: prospecto.id, tipo, fecha, nota: nota || null, hecha });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Acción guardada");
      router.refresh();
      onClose();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nueva acción · {prospecto.nombre}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Tipo">
            <Elegir value={tipo} onChange={(e) => setTipo(e.target.value as TipoAccion)}>
              {TIPOS_ACCION_MANUAL.map((t) => (
                <option key={t} value={t}>
                  {TIPO_ACCION_LABEL[t]}
                </option>
              ))}
            </Elegir>
          </Campo>
          <Campo label="Fecha">
            <Input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </Campo>
          <div className="sm:col-span-2">
            <Campo label="Nota">
              <Input value={nota} placeholder="qué hay que hacer o qué pasó" onChange={(e) => setNota(e.target.value)} />
            </Campo>
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={hecha} onChange={(e) => setHecha(e.target.checked)} />
            Ya está hecha
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={ok} disabled={pending}>
            Guardar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function HechaDialog({
  accion,
  prospecto,
  onClose,
}: {
  accion: AccionVista;
  prospecto: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [nota, setNota] = useState("");
  const [prox, setProx] = useState<{ tipo: TipoAccion | ""; fecha: string }>({ tipo: "", fecha: hoyStock() });
  const ok = () =>
    start(async () => {
      const r = await marcarHecha({
        accionId: accion.id,
        nota: nota || null,
        proxima: prox.tipo ? { tipo: prox.tipo, fecha: prox.fecha } : undefined,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(
        `Acción registrada${prox.tipo ? ` · próxima: ${TIPO_ACCION_LABEL[prox.tipo]} el ${fmtDate(prox.fecha)}` : ""}`,
      );
      router.refresh();
      onClose();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Marcar hecha · {TIPO_ACCION_LABEL[accion.tipo]} · {prospecto}
          </DialogTitle>
          {accion.nota && <DialogDescription>{accion.nota}</DialogDescription>}
        </DialogHeader>
        <Campo label="Qué pasó">
          <Input value={nota} placeholder="ej.: le gustó la crema, quiere 6 para empezar" onChange={(e) => setNota(e.target.value)} />
        </Campo>
        <div>
          <p className="mb-1.5 text-sm font-medium">
            Próxima acción <span className="font-normal text-muted-foreground">(opcional)</span>
          </p>
          <ProximaCampos {...prox} opcional onChange={(v) => setProx({ tipo: v.tipo, fecha: v.fecha })} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={ok} disabled={pending}>
            Guardar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ── Conversión ── */

export function ConversionDialog({
  prospecto,
  ventas,
  onClose,
}: {
  prospecto: ProspectoVista;
  ventas: VentaVinculable[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [buscando, startPadron] = useTransition();
  const [camino, setCamino] = useState<CaminoConversion>("con_factura");
  const [movimientoId, setMovimientoId] = useState("");
  const [condicionIva, setCondicionIva] = useState<CondicionIva>("consumidor_final");
  const [docTipo, setDocTipo] = useState<"cuit" | "dni">("cuit");
  const [docNumero, setDocNumero] = useState("");
  const [condicionPago, setCondicionPago] = useState<"contado" | "cta_cte">("contado");
  const [domCalle, setDomCalle] = useState(prospecto.direccion ?? "");
  const [razonSocial, setRazonSocial] = useState("");

  const incompleto =
    !docNumero.trim() || (condicionIva === "responsable_inscripto" && !domCalle.trim());

  const padron = () =>
    startPadron(async () => {
      const r = await traerDelPadron(docNumero);
      if (!r.ok) return void toast.error(r.error);
      setRazonSocial(r.datos.razonSocial);
      if (r.datos.condicionIva) setCondicionIva(r.datos.condicionIva);
      if (r.datos.domCalle) setDomCalle(r.datos.domCalle);
      toast.success(`Padrón: ${r.datos.razonSocial}`);
    });

  const ok = () =>
    start(async () => {
      const r = await convertirEnCliente({
        prospectoId: prospecto.id,
        camino,
        movimientoId: camino === "vincular" ? movimientoId || undefined : undefined,
        condicionIva,
        docTipo: docNumero.trim() ? docTipo : "sin_doc",
        docNumero: docNumero || null,
        condicionPago,
        domCalle: domCalle || null,
        razonSocial: razonSocial || null,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(
        `${prospecto.nombre} ahora es cliente${incompleto ? ' · queda con "Datos incompletos": la factura espera el CUIT/DNI' : ""}`,
      );
      onClose();
      if (r.siguiente) router.push(r.siguiente);
      else router.refresh();
    });

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-xl">Primera compra · {prospecto.nombre}</DialogTitle>
          <DialogDescription>
            Pasa a <b>Clientes</b> con esta misma ficha (contacto, dirección, mail, tipo, canal,
            responsable): no se crea otra.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 rounded-lg border p-3">
          <p className="text-sm font-medium">
            Datos para facturar{" "}
            <span className="font-normal text-muted-foreground">
              — si los tenés, cargalos ahora; si no, después en Clientes
            </span>
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Campo label="Condición frente al IVA">
              <Elegir value={condicionIva} onChange={(e) => setCondicionIva(e.target.value as CondicionIva)}>
                {condicionIvaEnum.map((c) => (
                  <option key={c} value={c}>
                    {CONDICION_IVA_LABEL[c]}
                  </option>
                ))}
              </Elegir>
            </Campo>
            <Campo label="Documento">
              <div className="flex gap-1.5">
                <Elegir className="!w-24" value={docTipo} onChange={(e) => setDocTipo(e.target.value as "cuit" | "dni")}>
                  <option value="cuit">CUIT</option>
                  <option value="dni">DNI</option>
                </Elegir>
                <Input value={docNumero} placeholder="número" onChange={(e) => setDocNumero(e.target.value)} />
              </div>
            </Campo>
            <div className="flex items-end">
              <Button
                variant="outline"
                className="w-full"
                disabled={buscando || docTipo !== "cuit" || docNumero.replace(/\D/g, "").length !== 11}
                onClick={padron}
              >
                {buscando ? "Consultando…" : "Traer del padrón de ARCA"}
              </Button>
            </div>
            <Campo label="Condición de pago">
              <Elegir value={condicionPago} onChange={(e) => setCondicionPago(e.target.value as "contado" | "cta_cte")}>
                <option value="contado">Contado</option>
                <option value="cta_cte">Cuenta corriente</option>
              </Elegir>
            </Campo>
            <div className="sm:col-span-2">
              <Campo label="Domicilio fiscal (obligatorio solo para Responsable Inscripto)">
                <Input value={domCalle} onChange={(e) => setDomCalle(e.target.value)} />
              </Campo>
            </div>
            {razonSocial && (
              <div className="sm:col-span-3">
                <Campo label="Razón social (del padrón)">
                  <Input value={razonSocial} onChange={(e) => setRazonSocial(e.target.value)} />
                </Campo>
              </div>
            )}
          </div>
          {incompleto && (
            <p className="text-xs text-amber-800 dark:text-amber-300">
              Sin {docNumero.trim() ? "domicilio fiscal" : "CUIT/DNI"} el cliente queda marcado “Datos
              incompletos”: la venta se carga igual, solo la factura espera.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">La venta</p>
          {CAMINOS_CONVERSION.map((c) => (
            <label key={c} className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" checked={camino === c} onChange={() => setCamino(c)} />
              {CAMINO_LABEL[c]}
            </label>
          ))}
          {camino === "vincular" && (
            <Elegir value={movimientoId} onChange={(e) => setMovimientoId(e.target.value)}>
              <option value="">Elegir la venta (pendientes de facturar, últimos 90 días)…</option>
              {ventas.map((v) => (
                <option key={v.id} value={v.id}>
                  {fmtDate(v.fecha)} · {v.cliente ?? "sin cliente"} · {fmtMoney(v.neto)}
                  {v.observaciones ? ` · ${v.observaciones.slice(0, 40)}` : ""}
                </option>
              ))}
            </Elegir>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={ok} disabled={pending || (camino === "vincular" && !movimientoId)}>
            {pending ? "Guardando…" : "Pasar a Clientes"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ── Ficha ── */

export function Ficha({
  p,
  etiquetas,
  hoy,
  editable,
  onClose,
  onEditar,
  onAccion,
  onHecha,
  onConvertir,
  onEtapa,
}: {
  p: ProspectoVista;
  etiquetas: Etiqueta[];
  hoy: string;
  editable: boolean;
  onClose: () => void;
  onEditar: () => void;
  onAccion: () => void;
  onHecha: (a: AccionVista) => void;
  onConvertir: () => void;
  onEtapa: (e: Exclude<Etapa, "PRIMERA_COMPRA">) => void;
}) {
  const etq = (id: number) => etiquetas.find((e) => e.id === id);
  const activo = esActivo(p.etapa);
  const compro = p.ventas.reduce((a, v) => a + v.neto, 0);
  const mov = (tipo: "tester" | "presentacion") =>
    `/movimientos/nuevo?tipo=${tipo}&prospecto=${p.id}`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="text-xl">{p.nombre}</DialogTitle>
          <DialogDescription>
            {TIPO_LABEL[p.tipo]} · {p.localidad || p.provincia || "—"} · responsable{" "}
            {p.responsable ?? "—"} · registrado el {fmtDate(p.fechaAlta)}
            {p.canal ? ` (${p.canal})` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          {p.etiquetas.map((id) => (
            <PillEtiqueta key={id} e={etq(id)} />
          ))}
          <div className="ml-auto flex flex-wrap gap-2">
            {editable && (
              <Button size="sm" variant="outline" onClick={onEditar}>
                Editar datos
              </Button>
            )}
            {editable && p.etapa !== "PRIMERA_COMPRA" && (
              <Button size="sm" onClick={onConvertir}>
                Registró su primera compra
              </Button>
            )}
            {p.clienteId && (
              <Button size="sm" variant="outline" render={<Link href={`/clientes/${p.clienteId}`} />}>
                Ver en Clientes
              </Button>
            )}
          </div>
        </div>

        {p.clienteIncompleto && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            ⚠️ <b>Datos incompletos:</b> falta el CUIT/DNI (o el domicilio fiscal de un RI). Las
            ventas se cargan, pero no se le puede facturar hasta completarlo en{" "}
            <Link className="underline" href={`/clientes/${p.clienteId}`}>
              Clientes
            </Link>
            .
          </div>
        )}

        {/* Etapas */}
        <div className="flex flex-wrap gap-1">
          {ETAPAS.map((e) => {
            const actual = p.etapa === e;
            const puede = editable && p.etapa !== "PRIMERA_COMPRA" && !actual;
            return (
              <button
                key={e}
                type="button"
                disabled={!puede}
                title={ETAPA[e].desc}
                onClick={() => (e === "PRIMERA_COMPRA" ? onConvertir() : onEtapa(e))}
                className={`rounded-lg border px-3 py-1.5 text-xs ${actual ? "border-primary bg-primary font-semibold text-primary-foreground" : puede ? "hover:bg-muted" : "opacity-60"}`}
              >
                {ETAPA[e].nombre}
              </button>
            );
          })}
        </div>
        {p.etapa === "PERDIDO" && (
          <p className="text-sm text-red-700 dark:text-red-400">
            Perdido el {fmtDate(p.perdidoEn)} · {p.perdidoMotivo}. Si vuelve a interesarse, tocá la
            etapa en la que está ahora para reactivarlo.
          </p>
        )}
        {p.etapa === "PRIMERA_COMPRA" && (
          <p className="text-sm text-emerald-700 dark:text-emerald-400">
            Cliente desde el {fmtDate(p.fechaPrimeraCompra)}. Las ventas siguen en{" "}
            <Link className="underline" href={`/clientes/${p.clienteId}`}>
              Clientes
            </Link>
            .
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
          <div className="space-y-4">
            <section className="rounded-lg border p-3">
              <h3 className="mb-2 text-sm font-semibold">Datos</h3>
              <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Contacto</dt>
                <dd>{p.contacto || "—"}</dd>
                <dt className="text-muted-foreground">Teléfono</dt>
                <dd>{p.telefono || "—"}</dd>
                <dt className="text-muted-foreground">Mail</dt>
                <dd>{p.mail || "—"}</dd>
                <dt className="text-muted-foreground">Dirección</dt>
                <dd>
                  {[p.direccion, p.localidad, p.provincia].filter(Boolean).join(" · ") || "—"}
                </dd>
                <dt className="text-muted-foreground">Instagram</dt>
                <dd>{p.instagram || "—"}</dd>
                <dt className="text-muted-foreground">Notas</dt>
                <dd className="whitespace-pre-line">{p.notas || "—"}</dd>
              </dl>
            </section>

            <section className="rounded-lg border p-3">
              <h3 className="mb-2 text-sm font-semibold">
                Muestras y presentaciones{" "}
                <span className="font-normal text-muted-foreground">
                  — movimientos Tester / Presentación con este destino
                </span>
              </h3>
              {p.muestras.length ? (
                <>
                  <table className="w-full text-sm [&_td]:py-1 [&_th]:py-1 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Tipo</th>
                        <th>Producto</th>
                        <th className="!text-right">Unid.</th>
                        <th className="!text-right">Costo</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {p.muestras.map((m, i) => (
                        <tr key={`${m.movimientoId}-${i}`} className="border-t">
                          <td className="tabular-nums">{fmtDate(m.fecha)}</td>
                          <td>{m.tipo === "tester" ? "Tester" : "Presentación"}</td>
                          <td>{m.producto}</td>
                          <td className="text-right tabular-nums">{fmtNumber(m.unidades)}</td>
                          <td className="text-right tabular-nums">{fmtMoney(m.costo)}</td>
                          <td className="text-right">
                            <Link className="text-xs underline" href={`/movimientos/${m.movimientoId}`}>
                              ver
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-sm">
                    Total: <b>{fmtNumber(p.muestrasU)} u · {fmtMoney(p.muestrasCosto)}</b>
                    {p.clienteId && (
                      <>
                        {" "}
                        · Compró: <b>{fmtMoney(compro)}</b> en {p.ventas.length} venta
                        {p.ventas.length === 1 ? "" : "s"}
                      </>
                    )}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Todavía no le dejamos nada.</p>
              )}
              {editable && activo && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" render={<Link href={mov("tester")} />}>
                    + Registrar muestra (Tester)
                  </Button>
                  <Button size="sm" variant="outline" render={<Link href={mov("presentacion")} />}>
                    + Registrar presentación
                  </Button>
                </div>
              )}
            </section>

            {p.clienteId && (
              <section className="rounded-lg border p-3">
                <h3 className="mb-2 text-sm font-semibold">Ventas como cliente</h3>
                {p.ventas.length ? (
                  <table className="w-full text-sm [&_td]:py-1">
                    <tbody>
                      {p.ventas.map((v) => (
                        <tr key={v.movimientoId} className="border-t">
                          <td className="tabular-nums">{fmtDate(v.fecha)}</td>
                          <td>{v.detalle}</td>
                          <td className="text-right tabular-nums">{fmtMoney(v.neto)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-muted-foreground">Todavía no hay ventas cargadas.</p>
                )}
              </section>
            )}
          </div>

          <section className="rounded-lg border p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Acciones</h3>
              {editable && (
                <Button size="sm" onClick={onAccion}>
                  + Acción
                </Button>
              )}
            </div>
            <ol className="space-y-2 border-l pl-3">
              {p.acciones.map((a) => {
                const venc = !a.hecha && diasA(a.fecha, hoy) < 0;
                return (
                  <li key={a.id} className={`text-sm ${a.hecha ? "" : "rounded-md bg-amber-50/70 p-1.5 dark:bg-amber-950/20"}`}>
                    <b>{TIPO_ACCION_LABEL[a.tipo]}</b>{" "}
                    {!a.hecha && (
                      <>
                        <span className="rounded-full bg-amber-100 px-1.5 text-[11px] text-amber-900 dark:bg-amber-900 dark:text-amber-100">
                          pendiente{venc ? " · vencida" : ""}
                        </span>{" "}
                        {editable && (
                          <button className="text-xs font-semibold text-primary underline" onClick={() => onHecha(a)}>
                            hecha
                          </button>
                        )}
                      </>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {fmtDate(a.fecha)} · {a.usuario ?? "—"}
                    </div>
                    {a.nota && <div className="text-sm">{a.nota}</div>}
                  </li>
                );
              })}
              {!p.acciones.length && <li className="text-sm text-muted-foreground">Sin acciones</li>}
            </ol>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
