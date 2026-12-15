"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Elegir, Tarjeta } from "@/components/gestion/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TIPO_LABEL } from "@/features/clientes/schema";
import { hoyStock } from "@/features/stock/schema";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

import { guardarConfigSeguimiento } from "./actions";
import {
  AccionDialog,
  ConversionDialog,
  diasA,
  EtapaDialog,
  Ficha,
  HechaDialog,
  PillEtapa,
  PillEtiqueta,
  Proxima,
  ProspectoDialog,
  type Responsable,
  type VentaVinculable,
} from "./_components/dialogos";
import {
  CANALES,
  ETAPA,
  ETAPAS,
  esActivo,
  MOTIVOS_PERDIDA,
  TIPO_ACCION_LABEL,
  TIPOS_ACCION_MANUAL,
  TIPOS_PROSPECTO,
  type AccionVista,
  type Etapa,
  type Etiqueta,
  type ProspectoVista,
} from "./schema";

type Tab = "pipe" | "lista" | "est" | "conf";

const claseTabla =
  "w-full text-left text-sm [&_th]:p-2.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_td]:p-2.5 [&_tr]:border-b";

export function SeguimientoPanel({
  prospectos,
  etiquetas,
  diasFrio,
  responsables,
  ventasVinculables,
  usuarioId,
  editable,
}: {
  prospectos: ProspectoVista[];
  etiquetas: Etiqueta[];
  diasFrio: number;
  responsables: Responsable[];
  ventasVinculables: VentaVinculable[];
  usuarioId: string;
  editable: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const hoy = hoyStock();
  const [tab, setTab] = useState<Tab>(() => {
    const t = params.get("tab");
    return t === "lista" || t === "est" || t === "conf" ? t : "pipe";
  });
  const [q, setQ] = useState("");
  const [soloPend, setSoloPend] = useState(params.get("pend") === "1");
  const [fEtq, setFEtq] = useState("");
  const [fResp, setFResp] = useState("");
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<Etapa | null>(null);

  const [nuevo, setNuevo] = useState(false);
  const [editando, setEditando] = useState<ProspectoVista | null>(null);
  const [etapaDlg, setEtapaDlg] = useState<{ p: ProspectoVista; e: Exclude<Etapa, "PRIMERA_COMPRA"> } | null>(null);
  const [accionDlg, setAccionDlg] = useState<ProspectoVista | null>(null);
  const [hechaDlg, setHechaDlg] = useState<{ a: AccionVista; p: string } | null>(null);
  const [convDlg, setConvDlg] = useState<ProspectoVista | null>(null);

  const fichaId = params.get("p");
  const ficha = fichaId ? prospectos.find((p) => p.id === fichaId) ?? null : null;
  const abrir = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set("p", id);
    else sp.delete("p");
    router.replace(`${pathname}${sp.size ? `?${sp}` : ""}`, { scroll: false });
  };

  const etq = (id: number) => etiquetas.find((e) => e.id === id);
  const activos = prospectos.filter((p) => esActivo(p.etapa));
  const pendientes = activos.filter((p) => p.proxima && p.proxima.fecha <= hoy);
  const vencidas = pendientes.filter((p) => p.proxima!.fecha < hoy).length;
  const anio = hoy.slice(0, 4);
  const hace12 = `${Number(anio) - 1}${hoy.slice(4)}`;
  const muestras12 = prospectos.flatMap((p) => p.muestras).filter((m) => m.fecha >= hace12);
  const convertidosAnio = prospectos.filter(
    (p) => p.etapa === "PRIMERA_COMPRA" && (p.fechaPrimeraCompra ?? "").startsWith(anio),
  );
  const perdidosAnio = prospectos.filter(
    (p) => p.etapa === "PERDIDO" && (p.perdidoEn ?? "").startsWith(anio),
  );
  const frios = activos.filter((p) => p.frio);

  const kpis = [
    { k: "Prospectos activos", v: String(activos.length), d: `${frios.length} fríos (+${diasFrio} días sin contacto)` },
    {
      k: "Acciones pendientes",
      v: String(pendientes.length),
      d: `${vencidas} vencidas · ${pendientes.length - vencidas} para hoy`,
      on: () => {
        setSoloPend(true);
        setTab("lista");
      },
    },
    {
      k: "Muestras 12 meses",
      v: `${fmtNumber(muestras12.reduce((a, m) => a + m.unidades, 0))} u`,
      d: `${fmtMoney(muestras12.reduce((a, m) => a + m.costo, 0))} a costo`,
    },
    { k: `Convertidos ${anio}`, v: String(convertidosAnio.length), d: "primera compra este año" },
    { k: `Perdidos ${anio}`, v: String(perdidosAnio.length), d: "con motivo" },
  ];

  const soltar = (p: ProspectoVista, e: Etapa) => {
    if (!editable || p.etapa === e) return;
    if (p.etapa === "PRIMERA_COMPRA")
      return void toast.error("Ya es cliente: su seguimiento sigue en Clientes.");
    if (e === "PRIMERA_COMPRA") setConvDlg(p);
    else setEtapaDlg({ p, e });
  };

  const lista = prospectos
    .filter((p) => {
      const t = q.trim().toLowerCase();
      return (
        !t ||
        p.nombre.toLowerCase().includes(t) ||
        (p.contacto ?? "").toLowerCase().includes(t) ||
        (p.localidad ?? "").toLowerCase().includes(t)
      );
    })
    .filter((p) => !soloPend || (esActivo(p.etapa) && p.proxima && p.proxima.fecha <= hoy))
    .filter((p) => !fEtq || p.etiquetas.includes(Number(fEtq)))
    .filter((p) => !fResp || p.responsableId === fResp);

  return (
    <div className="mx-auto max-w-[1600px] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Seguimiento comercial</h1>
          <p className="text-sm text-muted-foreground">
            Veterinarias, pet shops y personas a las que les estamos vendiendo: en qué etapa
            están, qué hicimos y qué sigue.
          </p>
        </div>
        {editable && <Button onClick={() => setNuevo(true)}>+ Nuevo prospecto</Button>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((t) => (
          <button
            key={t.k}
            type="button"
            disabled={!t.on}
            onClick={t.on}
            className={`rounded-xl border bg-card p-4 text-left ${t.on ? "hover:border-primary" : ""}`}
          >
            <p className="text-[11px] uppercase text-muted-foreground">{t.k}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{t.v}</p>
            <p className="text-xs text-muted-foreground">{t.d}</p>
          </button>
        ))}
      </div>

      <div className="flex gap-1 border-b" role="tablist">
        {(
          [
            ["pipe", "Pipeline"],
            ["lista", "Lista"],
            ["est", "Estadísticas"],
            ["conf", "Configuración"],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground"}`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === "pipe" && (
        <>
          <p className="text-xs text-muted-foreground">
            Arrastrá la tarjeta para cambiar de etapa (pide qué pasó y la próxima acción). Soltarla
            en “Primera compra” la pasa a Clientes.
          </p>
          <div className="grid gap-3 overflow-x-auto pb-2 lg:grid-cols-6">
            {ETAPAS.map((e) => {
              const ps = prospectos.filter((p) => p.etapa === e);
              return (
                <div
                  key={e}
                  onDragOver={(ev) => {
                    ev.preventDefault();
                    setSobre(e);
                  }}
                  onDragLeave={() => setSobre((s) => (s === e ? null : s))}
                  onDrop={() => {
                    const p = prospectos.find((x) => x.id === arrastrando);
                    setSobre(null);
                    setArrastrando(null);
                    if (p) soltar(p, e);
                  }}
                  className={`min-h-[300px] min-w-[220px] rounded-xl border p-2 ${sobre === e ? "border-primary bg-primary/5" : e === "PERDIDO" ? "bg-muted/40" : "bg-muted/20"}`}
                >
                  <h4 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold" title={ETAPA[e].desc}>
                    {ETAPA[e].nombre}
                    <span className="rounded-full bg-background px-2 text-xs text-muted-foreground">{ps.length}</span>
                  </h4>
                  <div className="space-y-2">
                    {ps.map((p) => (
                      <div
                        key={p.id}
                        draggable={editable && p.etapa !== "PRIMERA_COMPRA"}
                        onDragStart={(ev) => {
                          setArrastrando(p.id);
                          ev.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => setArrastrando(null)}
                        onClick={() => abrir(p.id)}
                        className="cursor-pointer rounded-lg border border-l-4 bg-card p-2.5 text-sm shadow-xs hover:shadow-sm"
                        style={{ borderLeftColor: p.etiquetas.length ? etq(p.etiquetas[0])?.color : undefined }}
                      >
                        <div className="flex items-start justify-between gap-1">
                          <b className="leading-tight">{p.nombre}</b>
                          {p.responsable && (
                            <span
                              title={p.responsable}
                              className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-semibold"
                            >
                              {p.responsable[0]}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {TIPO_LABEL[p.tipo]} · {p.localidad || p.provincia || "—"}
                        </div>
                        {p.etiquetas.length > 0 && (
                          <div className="mt-1">
                            {p.etiquetas.map((id) => (
                              <PillEtiqueta key={id} e={etq(id)} />
                            ))}
                          </div>
                        )}
                        {p.muestrasU > 0 && (
                          <div className="text-xs text-muted-foreground">
                            {fmtNumber(p.muestrasU)} muestras · {fmtMoney(p.muestrasCosto)}
                          </div>
                        )}
                        <div className="mt-1">
                          {e === "PRIMERA_COMPRA" ? (
                            <span className="text-xs text-emerald-700 dark:text-emerald-400">
                              Cliente desde {fmtDate(p.fechaPrimeraCompra)}
                              {p.clienteIncompleto && " · datos incompletos"}
                            </span>
                          ) : e === "PERDIDO" ? (
                            <span className="text-xs text-muted-foreground">{p.perdidoMotivo}</span>
                          ) : (
                            <Proxima a={p.proxima} hoy={hoy} />
                          )}
                        </div>
                        {p.frio && <div className="text-xs text-sky-700 dark:text-sky-400">❄ frío</div>}
                      </div>
                    ))}
                    {!ps.length && <div className="p-4 text-center text-xs text-muted-foreground">—</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {tab === "lista" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Input className="w-56" placeholder="Buscar por nombre" value={q} onChange={(e) => setQ(e.target.value)} />
              <Elegir className="!w-auto" value={fEtq} onChange={(e) => setFEtq(e.target.value)}>
                <option value="">Todas las etiquetas</option>
                {etiquetas.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.nombre}
                  </option>
                ))}
              </Elegir>
              <Elegir className="!w-auto" value={fResp} onChange={(e) => setFResp(e.target.value)}>
                <option value="">Todos los responsables</option>
                {responsables.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nombre}
                  </option>
                ))}
              </Elegir>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={soloPend} onChange={(e) => setSoloPend(e.target.checked)} />
                Solo con pendientes (hoy o vencidas)
              </label>
            </div>
            <span className="text-xs text-muted-foreground">
              {lista.length} de {prospectos.length} · ordenados por próxima acción
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className={`${claseTabla} min-w-[1200px]`}>
              <thead className="bg-muted/40">
                <tr>
                  <th>Prospecto</th>
                  <th>Tipo</th>
                  <th>Localidad</th>
                  <th>Etiquetas</th>
                  <th>Etapa</th>
                  <th>Responsable</th>
                  <th className="!text-right">Muestras</th>
                  <th>Última acción</th>
                  <th>Próxima acción</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lista.map((p) => (
                  <tr key={p.id} className="cursor-pointer hover:bg-muted/20" onClick={() => abrir(p.id)}>
                    <td>
                      <b>{p.nombre}</b>
                      {p.frio && <span className="ml-1 text-xs text-sky-700 dark:text-sky-400">❄ frío</span>}
                      <div className="text-xs text-muted-foreground">
                        {[p.contacto, p.telefono].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                    <td className="text-xs">{TIPO_LABEL[p.tipo]}</td>
                    <td>
                      {p.localidad || "—"}
                      <div className="text-xs text-muted-foreground">{p.provincia}</div>
                    </td>
                    <td>
                      {p.etiquetas.length ? (
                        p.etiquetas.map((id) => <PillEtiqueta key={id} e={etq(id)} />)
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td>
                      <PillEtapa etapa={p.etapa} />
                    </td>
                    <td>{p.responsable ?? "—"}</td>
                    <td className="text-right tabular-nums">
                      {p.muestrasU ? `${fmtNumber(p.muestrasU)} u · ${fmtMoney(p.muestrasCosto)}` : "—"}
                    </td>
                    <td className="text-xs">
                      {p.ultima ? `${TIPO_ACCION_LABEL[p.ultima.tipo]} · ${fmtDate(p.ultima.fecha)}` : "—"}
                    </td>
                    <td>{esActivo(p.etapa) ? <Proxima a={p.proxima} hoy={hoy} /> : "—"}</td>
                    <td className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {editable && p.proxima && esActivo(p.etapa) && (
                        <Button size="xs" className="mr-1" onClick={() => setHechaDlg({ a: p.proxima!, p: p.nombre })}>
                          Hecha
                        </Button>
                      )}
                      {editable && (
                        <Button size="xs" variant="outline" className="mr-1" onClick={() => setAccionDlg(p)}>
                          + Acción
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => abrir(p.id)}>
                        Abrir
                      </Button>
                    </td>
                  </tr>
                ))}
                {!lista.length && (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-muted-foreground">
                      No hay prospectos con ese filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "est" && <Estadisticas prospectos={prospectos} hoy={hoy} />}

      {tab === "conf" && (
        <Configuracion
          etiquetas={etiquetas}
          diasFrio={diasFrio}
          prospectos={prospectos}
          editable={editable}
        />
      )}

      {ficha && (
        <Ficha
          p={ficha}
          etiquetas={etiquetas}
          hoy={hoy}
          editable={editable}
          onClose={() => abrir(null)}
          onEditar={() => setEditando(ficha)}
          onAccion={() => setAccionDlg(ficha)}
          onHecha={(a) => setHechaDlg({ a, p: ficha.nombre })}
          onConvertir={() => setConvDlg(ficha)}
          onEtapa={(e) => setEtapaDlg({ p: ficha, e })}
        />
      )}
      {nuevo && (
        <ProspectoDialog
          etiquetas={etiquetas}
          responsables={responsables}
          usuarioId={usuarioId}
          onClose={() => setNuevo(false)}
          onDone={(id) => {
            setNuevo(false);
            abrir(id);
          }}
        />
      )}
      {editando && (
        <ProspectoDialog
          prospecto={editando}
          etiquetas={etiquetas}
          responsables={responsables}
          usuarioId={usuarioId}
          onClose={() => setEditando(null)}
          onDone={() => setEditando(null)}
        />
      )}
      {etapaDlg && <EtapaDialog prospecto={etapaDlg.p} etapa={etapaDlg.e} onClose={() => setEtapaDlg(null)} />}
      {accionDlg && <AccionDialog prospecto={accionDlg} onClose={() => setAccionDlg(null)} />}
      {hechaDlg && <HechaDialog accion={hechaDlg.a} prospecto={hechaDlg.p} onClose={() => setHechaDlg(null)} />}
      {convDlg && (
        <ConversionDialog prospecto={convDlg} ventas={ventasVinculables} onClose={() => setConvDlg(null)} />
      )}
    </div>
  );
}

function Barra({ label, v, max, extra }: { label: string; v: number; max: number; extra?: string }) {
  return (
    <div className="grid grid-cols-[170px_1fr_110px] items-center gap-3 py-1 text-sm">
      <span>{label}</span>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted">
        <i className="block h-full bg-primary" style={{ width: `${max ? Math.round((v / max) * 100) : 0}%` }} />
      </div>
      <b className="text-right tabular-nums">{extra ?? v}</b>
    </div>
  );
}

function Estadisticas({ prospectos, hoy }: { prospectos: ProspectoVista[]; hoy: string }) {
  const n = prospectos.length;
  const desde = `${Number(hoy.slice(0, 4)) - 1}${hoy.slice(4)}`;
  const conv = prospectos.filter((p) => p.etapa === "PRIMERA_COMPRA" && (p.fechaPrimeraCompra ?? "") >= desde);
  const perd = prospectos.filter((p) => p.etapa === "PERDIDO" && (p.perdidoEn ?? "") >= desde);
  const decididos = conv.length + perd.length;
  const diasProm = conv.length
    ? Math.round(conv.reduce((a, p) => a + diasA(p.fechaPrimeraCompra!, p.fechaAlta) * -1, 0) / conv.length)
    : null;
  const tipos = TIPOS_PROSPECTO.map((t) => ({ t, c: prospectos.filter((p) => p.tipo === t).length })).filter(
    (x) => x.c,
  );
  const grupo = (f: (p: ProspectoVista) => boolean) => {
    const ps = prospectos.filter(f);
    return { n: ps.length, costo: ps.reduce((a, p) => a + p.muestrasCosto, 0), u: ps.reduce((a, p) => a + p.muestrasU, 0) };
  };
  const mConv = grupo((p) => p.etapa === "PRIMERA_COMPRA");
  const mAct = grupo((p) => esActivo(p.etapa));
  const mPerd = grupo((p) => p.etapa === "PERDIDO");
  const compraron = prospectos
    .filter((p) => p.etapa === "PRIMERA_COMPRA")
    .reduce((a, p) => a + p.ventas.reduce((b, v) => b + v.neto, 0), 0);
  const maxMu = Math.max(mConv.costo, mAct.costo, mPerd.costo);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Tarjeta>
        <h2 className="mb-2 font-semibold">Prospectos por etapa</h2>
        {ETAPAS.map((e) => (
          <Barra key={e} label={ETAPA[e].nombre} v={prospectos.filter((p) => p.etapa === e).length} max={n} />
        ))}
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-2 font-semibold">Prospectos por tipo</h2>
        {tipos.map((x) => (
          <Barra key={x.t} label={TIPO_LABEL[x.t]} v={x.c} max={n} />
        ))}
        {!tipos.length && <p className="text-sm text-muted-foreground">Sin datos.</p>}
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-2 font-semibold">
          Conversión <span className="text-xs font-normal text-muted-foreground">últimos 12 meses</span>
        </h2>
        <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
          <dt>Compraron ÷ decididos (compraron + perdidos)</dt>
          <dd className="text-right font-semibold tabular-nums">
            {decididos ? `${Math.round((conv.length / decididos) * 100)} % (${conv.length} de ${decididos})` : "—"}
          </dd>
          <dt>Días promedio del alta a la primera compra</dt>
          <dd className="text-right font-semibold tabular-nums">{diasProm ?? "—"}</dd>
        </dl>
        <h3 className="mt-3 mb-1 text-sm font-medium">Motivos de pérdida</h3>
        {MOTIVOS_PERDIDA.map((m) => (
          <Barra key={m} label={m} v={perd.filter((p) => p.perdidoMotivo === m).length} max={perd.length} />
        ))}
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-2 font-semibold">Muestras: cuánto invertimos y qué volvió</h2>
        <Barra label={`Convertidos (${mConv.n})`} v={mConv.costo} max={maxMu} extra={fmtMoney(mConv.costo)} />
        <Barra label={`Activos (${mAct.n})`} v={mAct.costo} max={maxMu} extra={fmtMoney(mAct.costo)} />
        <Barra label={`Perdidos (${mPerd.n})`} v={mPerd.costo} max={maxMu} extra={fmtMoney(mPerd.costo)} />
        <p className="mt-3 text-sm">
          Los convertidos compraron <b>{fmtMoney(compraron)}</b> (neto) contra{" "}
          <b>{fmtMoney(mConv.costo)}</b> en muestras.
        </p>
      </Tarjeta>
    </div>
  );
}

function Configuracion({
  etiquetas,
  diasFrio,
  prospectos,
  editable,
}: {
  etiquetas: Etiqueta[];
  diasFrio: number;
  prospectos: ProspectoVista[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dias, setDias] = useState(String(diasFrio));
  const [nombres, setNombres] = useState(() => Object.fromEntries(etiquetas.map((e) => [e.id, e.nombre])));
  const guardar = () =>
    start(async () => {
      const r = await guardarConfigSeguimiento({
        diasFrio: Number(dias),
        etiquetas: etiquetas.map((e) => ({ id: e.id, nombre: nombres[e.id] ?? e.nombre })),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Configuración guardada");
      router.refresh();
    });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Tarjeta>
        <h2 className="mb-2 font-semibold">Etapas</h2>
        <ol className="space-y-1 text-sm">
          {ETAPAS.map((e, i) => (
            <li key={e}>
              <span className="text-muted-foreground">{i + 1}.</span> <b>{ETAPA[e].nombre}</b>{" "}
              <span className="text-muted-foreground">— {ETAPA[e].desc}</span>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-muted-foreground">
          El orden es orientativo: un prospecto puede entrar o moverse a cualquier etapa. “Primera
          compra” lo pasa a Clientes; “Perdido” pide motivo.
        </p>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-2 font-semibold">Etiquetas de color</h2>
        <div className="space-y-2">
          {etiquetas.map((e) => (
            <div key={e.id} className="flex items-center gap-3">
              <i className="size-4 shrink-0 rounded" style={{ background: e.color }} />
              <Input
                className="max-w-64"
                disabled={!editable}
                value={nombres[e.id] ?? ""}
                onChange={(ev) => setNombres((n) => ({ ...n, [e.id]: ev.target.value }))}
              />
              <span className="text-xs text-muted-foreground">
                {prospectos.filter((p) => p.etiquetas.includes(e.id)).length} prospecto(s)
              </span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Cinco colores fijos, nombre editable. Nunca rojo ni ámbar: esos quedan para las fechas de
          la próxima acción (vencida / hoy).
        </p>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-2 font-semibold">Avisos</h2>
        <label className="flex items-center gap-2 text-sm">
          Un prospecto queda “frío” después de
          <Input
            type="number"
            min={1}
            max={365}
            className="w-20"
            disabled={!editable}
            value={dias}
            onChange={(e) => setDias(e.target.value)}
          />
          días sin contacto.
        </label>
        {editable && (
          <Button className="mt-4" onClick={guardar} disabled={pending}>
            Guardar configuración
          </Button>
        )}
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-2 font-semibold">Listas fijas</h2>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="font-medium">Tipos (los mismos de Clientes)</dt>
            <dd className="text-muted-foreground">{TIPOS_PROSPECTO.map((t) => TIPO_LABEL[t]).join(" · ")}</dd>
          </div>
          <div>
            <dt className="font-medium">Tipos de acción</dt>
            <dd className="text-muted-foreground">
              {TIPOS_ACCION_MANUAL.map((t) => TIPO_ACCION_LABEL[t]).join(" · ")} · Cambio de etapa (automática)
            </dd>
          </div>
          <div>
            <dt className="font-medium">Canales</dt>
            <dd className="text-muted-foreground">{CANALES.join(" · ")}</dd>
          </div>
          <div>
            <dt className="font-medium">Motivos de pérdida</dt>
            <dd className="text-muted-foreground">{MOTIVOS_PERDIDA.join(" · ")}</dd>
          </div>
          <div>
            <dt className="font-medium">Provincia / localidad</dt>
            <dd className="text-muted-foreground">
              Las 24 jurisdicciones; barrios de CABA y partidos de Buenos Aires como sugerencia (se
              puede escribir otra). Compartido con Clientes y Proveedores.
            </dd>
          </div>
        </dl>
      </Tarjeta>
    </div>
  );
}
