'use client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DetailDrawer } from '@/components/saas/DetailDrawer';

/* Panel «Versiones» de una flota: la versión en curso + «Oferta 1», «Oferta 2»… (fotos completas del estudio).
   La flota sigue siendo una sola en Dashboard, Flotas y Estudio. Una oferta guardada se puede borrar (con confirmación). */

type Fila = Record<string, string>;
export interface FotoVersion { trabajo?: Fila[]; original?: Fila[]; oferta?: Fila[]; [k: string]: unknown }
interface Version {
  numero: number; nombre: string; estado: string; nota: string; creada_por: string; creada_en: string;
  num_vehiculos: number; prima_solicitada: number; prima_mmt: number;
}
interface EnCurso { num_vehiculos: number; prima_solicitada: number; prima_mmt: number; actualizada_en: string; igual_a: number | null }

const ESTADOS: Array<[string, string]> = [['guardada', 'Guardada'], ['enviada', 'Enviada'], ['aceptada', 'Aceptada'], ['descartada', 'Descartada']];
const eur = (n: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n ?? 0);
const fecha = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' }).format(d); };
/** Importe tolerante: 1650 · '1650.00' · '1.650,00' → número. */
export const num = (v: unknown): number => {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  let s = String(v ?? '').replace(/[^\d,.-]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isFinite(n) ? n : 0;
};

interface Veh { matricula: string; tipo: string; cobertura: string; solicitada: number; mmt: number }
/** Vehículos de una foto: matrícula, tipología, cobertura y sus dos primas. */
export function vehiculosDe(f: FotoVersion): Veh[] {
  const base = (f.trabajo?.length ? f.trabajo : f.original ?? []).filter(r => r?.['matricula']?.trim());
  const of = new Map((f.oferta ?? []).filter(r => r?.['matricula']).map(r => [r['matricula'].trim().toUpperCase(), r]));
  return base.map(r => {
    const m = r['matricula'].trim().toUpperCase(); const o = of.get(m);
    return {
      matricula: m, tipo: r['tipo_vehiculo'] || o?.['tipo_vehiculo'] || '', cobertura: o?.['coberturas'] || r['coberturas_solicitadas'] || '',
      solicitada: num(r['prima_referencia']), mmt: o ? (String(o['_primaOverride'] ?? '').trim() ? num(o['_primaOverride']) : num(o['oferta_prima_mmt'])) : 0,
    };
  });
}

interface Diferencias { quitados: Veh[]; nuevos: Veh[]; cambiados: Array<{ a: Veh; b: Veh }>; iguales: number }
/** Qué cambia de la foto `a` (oferta guardada) a la foto `b` (en curso). */
export function comparar(a: FotoVersion, b: FotoVersion): Diferencias {
  const va = vehiculosDe(a), vb = vehiculosDe(b);
  const ma = new Map(va.map(v => [v.matricula, v])), mb = new Map(vb.map(v => [v.matricula, v]));
  const cambiados: Diferencias['cambiados'] = []; let iguales = 0;
  for (const x of va) {
    const y = mb.get(x.matricula); if (!y) continue;
    if (x.cobertura !== y.cobertura || Math.abs(x.solicitada - y.solicitada) > 0.005 || Math.abs(x.mmt - y.mmt) > 0.005) cambiados.push({ a: x, b: y }); else iguales++;
  }
  return { quitados: va.filter(v => !mb.has(v.matricula)), nuevos: vb.filter(v => !ma.has(v.matricula)), cambiados, iguales };
}

interface Props {
  abierto: boolean;
  onClose: () => void;
  carpetaId: string;
  nombreFlota: string;
  /** Guarda en el servidor lo que hay ahora en pantalla. Devuelve false si no ha podido. */
  guardarAntes: () => Promise<boolean>;
  /** Foto de lo que hay ahora en pantalla (para comparar). */
  fotoEnCurso: () => FotoVersion;
  /** La versión en curso ha cambiado en el servidor: hay que recargar la flota. */
  onRecuperada: () => Promise<void>;
  /** Descarga el paquete (Excel) de una foto. */
  onDescargar: (foto: FotoVersion, etiqueta: string) => Promise<void>;
}

export function Versiones({ abierto, onClose, carpetaId, nombreFlota, guardarAntes, fotoEnCurso, onRecuperada, onDescargar }: Props) {
  const base = `/api/flotas/carpetas/${encodeURIComponent(carpetaId)}/versiones`;
  const [lista, setLista] = useState<Version[] | null>(null);
  const [enCurso, setEnCurso] = useState<EnCurso | null>(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [nota, setNota] = useState('');
  const [vista, setVista] = useState<{ modo: 'ver' | 'comparar'; v: Version; foto: FotoVersion } | null>(null);
  const [confirmar, setConfirmar] = useState<number | null>(null);
  const [borrar, setBorrar] = useState<number | null>(null);
  const [sig, setSig] = useState(1);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(base, { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || 'No se han podido leer las versiones');
      setLista(j.versiones ?? []); setEnCurso(j.en_curso ?? null); setSig(j.siguiente ?? ((j.versiones?.[0]?.numero ?? 0) + 1)); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'No se han podido leer las versiones'); }
  }, [base]);

  useEffect(() => {
    if (!abierto) return;
    setVista(null); setConfirmar(null); setBorrar(null); setAviso(''); setNota(''); setLista(null);
    // Primero se guarda lo que hay en pantalla: así el resumen de «en curso» es el real.
    let vivo = true;
    (async () => { await guardarAntes(); if (vivo) await cargar(); })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, carpetaId]);

  const siguiente = sig;

  const eliminar = async (v: Version) => {
    setOcupado(`del${v.numero}`); setError(''); setAviso('');
    try {
      const r = await fetch(`${base}/${v.numero}/borrar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j?.error || 'No se ha podido borrar la versión');
      setAviso(`${v.nombre} borrada. La versión en curso no ha cambiado.`);
      setBorrar(null); await cargar();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se ha podido borrar la versión'); }
    finally { setOcupado(''); }
  };

  const guardar = async () => {
    setOcupado('guardar'); setError(''); setAviso('');
    try {
      if (!(await guardarAntes())) throw new Error('No se ha podido guardar lo que hay en pantalla. Revisa la conexión y vuelve a intentarlo.');
      const r = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nota }) });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j?.error || 'No se ha podido guardar la versión');
      setAviso(j.creada ? `Guardada como Oferta ${j.numero}.` : `No hay cambios desde la Oferta ${j.numero}: no se ha creado otra.`);
      setNota(''); await cargar();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se ha podido guardar la versión'); }
    finally { setOcupado(''); }
  };

  const leer = async (v: Version): Promise<FotoVersion> => {
    const r = await fetch(`${base}/${v.numero}`, { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error || 'No se ha podido leer la versión');
    return j.data as FotoVersion;
  };

  const abrir = async (v: Version, modo: 'ver' | 'comparar') => {
    setOcupado(`${modo}${v.numero}`); setError('');
    try { setVista({ modo, v, foto: await leer(v) }); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se ha podido leer la versión'); }
    finally { setOcupado(''); }
  };

  const descargar = async (v: Version) => {
    setOcupado(`bajar${v.numero}`); setError('');
    try { await onDescargar(await leer(v), v.nombre); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se ha podido descargar'); }
    finally { setOcupado(''); }
  };

  const etiquetar = async (v: Version, estado: string) => {
    setLista(l => l?.map(x => x.numero === v.numero ? { ...x, estado } : x) ?? l);
    const r = await fetch(`${base}/${v.numero}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ estado }) }).catch(() => null);
    if (!r?.ok) { setError('No se ha podido cambiar la etiqueta.'); await cargar(); }
  };

  const recuperar = async (v: Version) => {
    setOcupado(`rec${v.numero}`); setError(''); setAviso('');
    try {
      if (!(await guardarAntes())) throw new Error('No se ha podido guardar lo que hay en pantalla. No se ha recuperado nada.');
      const r = await fetch(`${base}/${v.numero}/recuperar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j?.error || 'No se ha podido recuperar la versión');
      await onRecuperada();
      setAviso(`La Oferta ${v.numero} es ahora la versión en curso. Lo que había ${j.guardada_nueva ? 'ha quedado guardado' : 'ya estaba guardado'} como Oferta ${j.guardada_como}.`);
      setConfirmar(null); await cargar();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se ha podido recuperar la versión'); }
    finally { setOcupado(''); }
  };

  return (
    <DetailDrawer isOpen={abierto} onClose={onClose} data={null}>
      <div className="over">VERSIONES</div>
      <h3>{nombreFlota || 'Flota'}</h3>
      {vista ? <Detalle vista={vista} enCurso={fotoEnCurso} volver={() => setVista(null)} /> : (
        <div className="vs">
          <p className="desc">Cada oferta guardada es una foto completa del estudio: vehículos, SINCO, coberturas y primas. La flota sigue siendo una sola; aquí se guarda su historia.</p>
          {error && <div className="confirm" role="alert">{error}</div>}
          {aviso && <div className="vs-ok" role="status">{aviso}</div>}

          <h4>En curso</h4>
          {enCurso ? (
            <div className="kv">
              <div><label>Vehículos</label><span>{enCurso.num_vehiculos}</span></div>
              <div><label>Situación</label><span>{enCurso.igual_a ? `Igual que la Oferta ${enCurso.igual_a}` : 'Con cambios sin guardar como oferta'}</span></div>
              <div><label>Prima solicitada</label><span>{eur(enCurso.prima_solicitada)}</span></div>
              <div><label>Prima MMT</label><span>{eur(enCurso.prima_mmt)}</span></div>
            </div>
          ) : <p className="desc">{error ? '' : 'Cargando…'}</p>}
          <div className="fld" style={{ marginTop: 16 }}>
            <label htmlFor="vs_nota">Nota (opcional)</label>
            <input id="vs_nota" className="inp" value={nota} maxLength={200} onChange={e => setNota(e.target.value)} placeholder="Ej.: sin los 6 remolques, todo riesgo en tractoras" />
          </div>
          <div className="dacts">
            <button type="button" className="mini pri" disabled={!!ocupado || !lista} onClick={guardar}>
              {ocupado === 'guardar' ? 'Guardando…' : `Guardar como Oferta ${siguiente}`}
            </button>
          </div>

          <h4>Ofertas guardadas</h4>
          {lista && lista.length === 0 && <p className="desc">Todavía no hay ninguna. Cuando tengas una oferta lista, guárdala aquí y sigue trabajando sobre la versión en curso.</p>}
          {lista?.map(v => (
            <div key={v.numero} className="vs-it">
              <div className="vs-h">
                <b>{v.nombre}</b>
                {enCurso?.igual_a === v.numero && <span className="vs-tag">En curso</span>}
                <select className="select vs-sel" aria-label={`Etiqueta de la ${v.nombre}`} value={v.estado} onChange={e => etiquetar(v, e.target.value)}>
                  {ESTADOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                </select>
              </div>
              <div className="vs-m">{fecha(v.creada_en)}{v.creada_por ? ` · ${v.creada_por}` : ''} · {v.num_vehiculos} vehículos · Solicitada {eur(v.prima_solicitada)} · MMT {eur(v.prima_mmt)}</div>
              {v.nota && <div className="vs-n">{v.nota}</div>}
              <div className="dacts">
                <button type="button" className="mini" disabled={!!ocupado} onClick={() => abrir(v, 'ver')}>{ocupado === `ver${v.numero}` ? 'Abriendo…' : 'Ver'}</button>
                <button type="button" className="mini" disabled={!!ocupado} onClick={() => abrir(v, 'comparar')}>{ocupado === `comparar${v.numero}` ? 'Comparando…' : 'Comparar con en curso'}</button>
                <button type="button" className="mini" disabled={!!ocupado} onClick={() => descargar(v)}>{ocupado === `bajar${v.numero}` ? 'Generando…' : 'Descargar'}</button>
                <button type="button" className="mini" disabled={!!ocupado || enCurso?.igual_a === v.numero} title={enCurso?.igual_a === v.numero ? 'Ya es la versión en curso' : 'Ponerla como versión en curso'} onClick={() => { setBorrar(null); setConfirmar(v.numero); }}>Recuperar</button>
                <button type="button" className="mini danger" disabled={!!ocupado} title="Borrar esta oferta guardada" onClick={() => { setConfirmar(null); setBorrar(v.numero); }}>Borrar</button>
              </div>
              {borrar === v.numero && (
                <div className="confirm">
                  ¿Borrar la {v.nombre}? Se elimina esta oferta guardada y no se puede deshacer. La versión en curso y las demás ofertas no cambian.
                  <div className="row">
                    <button type="button" className="mini pri" disabled={!!ocupado} onClick={() => eliminar(v)}>{ocupado === `del${v.numero}` ? 'Borrando…' : `Sí, borrar la ${v.nombre}`}</button>
                    <button type="button" className="mini" disabled={!!ocupado} onClick={() => setBorrar(null)}>Cancelar</button>
                  </div>
                </div>
              )}
              {confirmar === v.numero && (
                <div className="confirm">
                  La {v.nombre} pasará a ser la versión en curso. Lo que hay ahora no se pierde: se guarda antes como Oferta {siguiente} (si tiene cambios).
                  <div className="row">
                    <button type="button" className="mini pri" disabled={!!ocupado} onClick={() => recuperar(v)}>{ocupado === `rec${v.numero}` ? 'Recuperando…' : `Recuperar la ${v.nombre}`}</button>
                    <button type="button" className="mini" disabled={!!ocupado} onClick={() => setConfirmar(null)}>Cancelar</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </DetailDrawer>
  );
}

function Detalle({ vista, enCurso, volver }: { vista: { modo: 'ver' | 'comparar'; v: Version; foto: FotoVersion }; enCurso: () => FotoVersion; volver: () => void }) {
  const { modo, v, foto } = vista;
  const vehs = useMemo(() => vehiculosDe(foto), [foto]);
  const grupos = useMemo(() => {
    const m = new Map<string, { tipo: string; cob: string; n: number; sol: number; mmt: number }>();
    for (const x of vehs) {
      const k = `${x.tipo}||${x.cobertura}`; const g = m.get(k) ?? { tipo: x.tipo || 'Sin tipología', cob: x.cobertura || '—', n: 0, sol: 0, mmt: 0 };
      g.n++; g.sol += x.solicitada; g.mmt += x.mmt; m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [vehs]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dif = useMemo(() => modo === 'comparar' ? comparar(foto, enCurso()) : null, [modo, foto]);
  const actuales = useMemo(() => modo === 'comparar' ? vehiculosDe(enCurso()) : [], // eslint-disable-next-line react-hooks/exhaustive-deps
    [modo, foto]);
  const tot = (l: Veh[], k: 'solicitada' | 'mmt') => l.reduce((s, x) => s + x[k], 0);

  return (
    <div className="vs">
      <div className="dacts" style={{ marginTop: 0, marginBottom: 6 }}><button type="button" className="mini" onClick={volver}>← Volver a las versiones</button></div>
      <p className="desc"><b>{v.nombre}</b> · {fecha(v.creada_en)}{v.creada_por ? ` · ${v.creada_por}` : ''}{v.nota ? ` · ${v.nota}` : ''}. Solo lectura.</p>

      {modo === 'ver' && <>
        <h4>Por tipología y cobertura</h4>
        <table className="dtbl">
          <thead><tr><th>Tipología · cobertura</th><th>Veh.</th><th>Solicitada</th><th>MMT</th></tr></thead>
          <tbody>
            {grupos.map(g => <tr key={g.tipo + g.cob}><td className="nm">{g.tipo} · {g.cob}</td><td>{g.n}</td><td>{eur(g.sol)}</td><td>{eur(g.mmt)}</td></tr>)}
            <tr><td className="nm"><b>Total</b></td><td><b>{vehs.length}</b></td><td><b>{eur(tot(vehs, 'solicitada'))}</b></td><td><b>{eur(tot(vehs, 'mmt'))}</b></td></tr>
          </tbody>
        </table>
        <h4>Vehículos ({vehs.length})</h4>
        <table className="dtbl">
          <thead><tr><th>Matrícula</th><th>Tipología</th><th>Cobertura</th><th>Solicitada</th><th>MMT</th></tr></thead>
          <tbody>{vehs.map(x => <tr key={x.matricula}><td className="nm">{x.matricula}</td><td>{x.tipo}</td><td>{x.cobertura}</td><td>{eur(x.solicitada)}</td><td>{eur(x.mmt)}</td></tr>)}</tbody>
        </table>
      </>}

      {modo === 'comparar' && dif && <>
        <h4>{v.nombre} frente a la versión en curso</h4>
        <table className="dtbl">
          <thead><tr><th></th><th>{v.nombre}</th><th>En curso</th><th>Diferencia</th></tr></thead>
          <tbody>
            <tr><td className="nm">Vehículos</td><td>{vehs.length}</td><td>{actuales.length}</td><td>{actuales.length - vehs.length > 0 ? '+' : ''}{actuales.length - vehs.length}</td></tr>
            <tr><td className="nm">Prima solicitada</td><td>{eur(tot(vehs, 'solicitada'))}</td><td>{eur(tot(actuales, 'solicitada'))}</td><td>{eur(tot(actuales, 'solicitada') - tot(vehs, 'solicitada'))}</td></tr>
            <tr><td className="nm">Prima MMT</td><td>{eur(tot(vehs, 'mmt'))}</td><td>{eur(tot(actuales, 'mmt'))}</td><td>{eur(tot(actuales, 'mmt') - tot(vehs, 'mmt'))}</td></tr>
          </tbody>
        </table>
        {dif.quitados.length + dif.nuevos.length + dif.cambiados.length === 0 && <p className="desc" style={{ marginTop: 14 }}>No hay diferencias en vehículos, coberturas ni primas.</p>}
        {dif.quitados.length > 0 && <>
          <h4>Estaban en la {v.nombre} y ya no están ({dif.quitados.length})</h4>
          <table className="dtbl"><thead><tr><th>Matrícula</th><th>Tipología</th><th>Cobertura</th><th>MMT</th></tr></thead>
            <tbody>{dif.quitados.map(x => <tr key={x.matricula}><td className="nm">{x.matricula}</td><td>{x.tipo}</td><td>{x.cobertura}</td><td>{eur(x.mmt)}</td></tr>)}</tbody></table>
        </>}
        {dif.nuevos.length > 0 && <>
          <h4>Nuevos en la versión en curso ({dif.nuevos.length})</h4>
          <table className="dtbl"><thead><tr><th>Matrícula</th><th>Tipología</th><th>Cobertura</th><th>MMT</th></tr></thead>
            <tbody>{dif.nuevos.map(x => <tr key={x.matricula}><td className="nm">{x.matricula}</td><td>{x.tipo}</td><td>{x.cobertura}</td><td>{eur(x.mmt)}</td></tr>)}</tbody></table>
        </>}
        {dif.cambiados.length > 0 && <>
          <h4>Con cobertura o prima distinta ({dif.cambiados.length})</h4>
          <table className="dtbl"><thead><tr><th>Matrícula</th><th>Cobertura</th><th>Solicitada</th><th>MMT</th></tr></thead>
            <tbody>{dif.cambiados.map(({ a, b }) => <tr key={a.matricula}><td className="nm">{a.matricula}</td>
              <td>{a.cobertura === b.cobertura ? a.cobertura : `${a.cobertura || '—'} → ${b.cobertura || '—'}`}</td>
              <td>{Math.abs(a.solicitada - b.solicitada) > 0.005 ? `${eur(a.solicitada)} → ${eur(b.solicitada)}` : eur(a.solicitada)}</td>
              <td>{Math.abs(a.mmt - b.mmt) > 0.005 ? `${eur(a.mmt)} → ${eur(b.mmt)}` : eur(a.mmt)}</td></tr>)}</tbody></table>
        </>}
        <p className="desc" style={{ marginTop: 14 }}>{dif.iguales} vehículos sin cambios.</p>
      </>}
    </div>
  );
}
