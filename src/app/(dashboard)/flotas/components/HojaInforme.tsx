"use client";

import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { consolidarSinco, consolidarSincoPorTipo } from '@/core/flotas';
import type { ResumenSinco } from '@/core/flotas';
import type { FlotaHeader, CoberturaRow } from './types';
import type { DanosPropiosData } from '@/core/flotas';
import { nf, dec, eur, signedPc } from '@/lib/fmt';
import { DetailDrawer, type DetailDrawerData } from '@/components/saas/DetailDrawer';
import ConfigCoberturas, { type GrupoConfig } from './ConfigCoberturas';
import { PRODUCTOS, PRODUCTO_DEF, aOfertaRow, garantiasOferta, inferirConfig, normalizarConfig, tipoKeyDesdeEtiqueta, type ConfigCobertura } from '@/core/flotas/catalogoCoberturas';

// ─── Types ────────────────────────────────────────────────────────────────────

interface SincoManualEntry {
  matricula: string;
  num_siniestros: number;
  fec_ini_cobertura: string;
  fec_vcto: string;
  codigo_retorno: string;
  garantias: string;
  observaciones: string;
}

interface SincoGlobal {
  siniestrosTotales: number;
  anyosExperiencia: number;
  frecuencia: number;
  observaciones: string;
}

interface TarifaEntry {
  tipo: string;
  cobertura: string;
  precio: number;
}

interface Props {
  header?: FlotaHeader;
  carpetaNombre?: string;
  trabajoRows: Record<string, string>[];
  coberturas: CoberturaRow[];
  sincoResultRows: Record<string, string>[];
  sincoManual: SincoManualEntry[];
  sincoGlobal: SincoGlobal | null;
  primasMmtValues?: Record<string, number>;
  onPrimasMmtChange?: (primas: Record<string, number>) => void;
  configCoberturas?: Record<string, ConfigCobertura>;
  onConfigCoberturasChange?: (cfg: Record<string, ConfigCobertura>) => void;
  /** Permite cambiar la cobertura solicitada de una matrícula concreta (feature pedida 15/11). */
  onTrabajoRowChange?: (matricula: string, patch: Record<string, string>) => void;
  tarifaFlota?: TarifaEntry[];
  corredorLabel?: string;
  /** Nombre del corredor para mostrar junto al ámbito/ADR en la línea de info del Informe. */
  corredorNombre?: string;
  /** Comercial asignado al corredor; aparece junto al nombre del corredor. */
  corredorComercial?: string;
  danosPropios?: DanosPropiosData;
  observacion?: string;
  /** Vuelve a leer la tarifa del Admin y recalcula las primas del estudio (lo resuelve la página). */
  onActualizarPrimas?: () => void;
  actualizandoPrimas?: boolean;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const normTipo = (t: string) => {
  const u = t.toUpperCase().trim();
  return u || 'SIN TIPO';
};

const fmtEur = (n: number) => eur(n, 2);
const fmtEur2 = (n: number) => eur(n, 2);
const fmt2 = (n: number) => dec(n, 2);

// frecuencia es un ratio (0.14 = 14%); null = sin exposición válida
const fmtFreq = (n: number | null) =>
  n === null ? 'Sin exp.' : (isNaN(n) || !isFinite(n) ? '—' : `${dec(n * 100, 1)} %`);

const today = () => new Date().toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });

const COB_NOMBRES: Record<string, string> = {
  RC:       'Responsabilidad Civil',
  RCO_1:   'RC — Daños Materiales',
  RCO_2:   'RC — Daños Corporales',
  RCS_1:   'RC Voluntaria',
  DEFA_1:  'Defensa Jurídica',
  DEFC_1:  'Defensa Jurídica',
  DEFM_1:  'Defensa Jurídica',
  DEFM_2:  'Defensa — Infracciones',
  DEF_2:   'Asesoramiento Jurídico',
  DEF_3:   'Defensa — Infracciones',
  DEF_4:   'Recuperación de Puntos',
  DP_1:    'Daños Propios',
  DP_2:    'Daños Propios — Pintura',
  ROBO_1:  'Robo',
  ROBO_2:  'Intento de Robo',
  ROBOM_1: 'Robo (Moto)',
  ROBOM_2: 'Robo (Moto)',
  LUN_1:   'Rotura de Lunas',
  LUN_2:   'Reparación de Lunas',
  LCE_1:   'Asistencia en Viaje',
  AV_1:    'Asistencia en Viaje',
  AV_4:    'Asistencia en Viaje',
  AVM_1:   'Asistencia en Viaje (Moto)',
  INC_1:   'Incendio',
  INCM_1:  'Incendio (Moto)',
  OCA_1:   'Seguro del Conductor',
  OCA_2:   'Conductor y Ocupantes',
  OC_1:    'Seguro del Conductor',
  OCM_1:   'Seguro del Conductor (Moto)',
  ANI_1:   'Colisión con Animales',
  PTOT_1:  'Pérdida Total',
  PTOT_2:  'Robo con Pérdida Total',
  INV_1:   'Seguro Individual',
  CA_1:    'Daños al Casco',
};

// ─── PDF Generator ────────────────────────────────────────────────────────────

let _logoCache: string | null = null;
async function fetchLogoDataUrl(): Promise<string> {
  if (_logoCache) return _logoCache;
  try {
    const res = await fetch('/ORION_LOGO.png');
    if (!res.ok) return '';
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const CHUNK = 8192;
    let bin = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    _logoCache = 'data:image/png;base64,' + btoa(bin);
    return _logoCache;
  } catch {
    return '';
  }
}

// Convierte serial de Excel a dd/mm/yyyy si el valor es un número puro de 5+ dígitos > 40000
const fmtDateField = (v?: string): string => {
  if (!v) return '';
  const trimmed = v.trim();
  if (/^\d{5,}$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    if (n > 40000) {
      const d = new Date(Math.round((n - 25569) * 86400 * 1000));
      return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
  }
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return v;
};

function buildPdfHtml(data: {
  header?: FlotaHeader;
  pivot: { tipos: string[]; cobs: string[]; counts: Record<string, Record<string, number>> };
  totalVehiculos: number;
  /** label combinado + desglose numérico. Si hay ambos, PDF muestra "Nacional N · Internacional M". */
  ambitoLabel: string | null;
  ambitoDesglose?: { nacional: number; internacional: number; sinDato: number } | null;
  numTomadores: number;
  adrActivo: boolean;
  sinco: { label: string; values: [string, string][] } | null;
  danosPropiosPdf?: { values: [string, string][] } | null;
  primasSol: { tipo: string; cob: string; count: number; media: number; total: number }[];
  mmtRows: { tipo: string; cob: string; count: number; prima: number | null; total: number | null }[];
  corredorLabel?: string;
  corredorNombre?: string;
  corredorComercial?: string;
  formaPago?: string;
  cobAnexo: { titulo: string; tipologias?: string[]; garantias: string[] }[];
  sincoPorTipo?: { tipologia: string; resumen: ResumenSinco }[];
  fechaVctoDisplay?: string | null;
  logoSrc?: string;
  tomadoresArr?: string[];
  carpetaNombre?: string;
  observacion?: string;
}): string {
  const { header, pivot, totalVehiculos, ambitoLabel, ambitoDesglose, numTomadores, adrActivo, sinco, danosPropiosPdf, primasSol, mmtRows, corredorLabel, corredorNombre, corredorComercial, formaPago, cobAnexo, sincoPorTipo } = data;

  // Texto Ámbito mejorado: si hay nacional + internacional desglosa; si no, el label original.
  const ambitoTxt = (() => {
    if (!ambitoDesglose) return ambitoLabel;
    const { nacional, internacional } = ambitoDesglose;
    if (nacional > 0 && internacional > 0) return `Nacional ${nf(nacional)} · Internacional ${nf(internacional)}`;
    if (internacional > 0 && nacional === 0) return `Internacional (${nf(internacional)})`;
    if (nacional > 0 && internacional === 0) return `Nacional (${nf(nacional)})`;
    return ambitoLabel;
  })();
  // El HTML se escribe tal cual en una ventana de ORION: cualquier texto que venga de la flota (nombre, tipologías del
  // Excel del corredor, corredor…) se escapa para que nunca pueda colar etiquetas ni código.
  const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const escObs = data.observacion ? esc(data.observacion) : '';
  const totalSol = primasSol.reduce((a, r) => a + r.total, 0);
  const totalMmt = mmtRows.reduce((a, r) => a + (r.total ?? 0), 0);
  const dif      = totalMmt - totalSol;
  const pctDif   = totalSol > 0 ? (dif / totalSol) * 100 : 0;
  const dateStr  = today();

  const fleetName = data.carpetaNombre?.trim() || header?.tomador?.trim() || data.tomadoresArr?.[0]?.trim() || '';

  const brandrow = (slim = false) => `<div class="ph${slim ? ' slim' : ''}">
  <div class="ph-l"><b>MMT Seguros</b>${slim ? `<span>${esc(fleetName || 'Análisis técnico de flotas')}</span>` : '<span>Departamento Técnico</span>'}</div>
  <div class="ph-r">${esc([corredorLabel, dateStr].filter(Boolean).join(' · '))}</div>
</div>`;

  // Pivot rows
  const pivotRows = pivot.tipos.map(tipo => {
    const total = pivot.cobs.reduce((a, c) => a + (pivot.counts[tipo]?.[c] ?? 0), 0);
    return `<tr>
      <td>${esc(tipo)}</td>
      <td class="cnt"><b>${nf(total)}</b></td>
      ${pivot.cobs.map(c => `<td class="cnt">${nf(pivot.counts[tipo]?.[c] ?? 0)}</td>`).join('')}
    </tr>`;
  }).join('');
  const pivotTotals = pivot.cobs.map(c =>
    `<td class="cnt">${nf(pivot.tipos.reduce((a, t) => a + (pivot.counts[t]?.[c] ?? 0), 0))}</td>`
  ).join('');

  // Hero strip: todos los datos relevantes del estudio en una única tira.
  const heroHtml = `<div class="hero">
    ${data.fechaVctoDisplay ? `<div><small>Vencimiento</small><strong>${esc(data.fechaVctoDisplay)}</strong></div>` : ''}
    ${ambitoTxt             ? `<div><small>Ámbito</small><strong>${esc(ambitoTxt)}</strong></div>` : ''}
    ${header?.cif           ? `<div><small>CIF / NIF</small><strong>${esc(header.cif)}</strong></div>` : ''}
    ${numTomadores > 1      ? `<div><small>Tomadores</small><strong>${nf(numTomadores)}</strong></div>` : ''}
    ${formaPago             ? `<div><small>Forma de pago</small><strong>${esc(formaPago)}</strong></div>` : ''}
    <div><small>ADR</small><strong>${adrActivo ? 'Sí' : 'No'}</strong></div>
    ${corredorNombre        ? `<div><small>Correduría</small><strong>${esc(corredorNombre)}</strong></div>` : ''}
    ${corredorComercial     ? `<div><small>Comercial</small><strong>${esc(corredorComercial)}</strong></div>` : ''}
  </div>`;

  // SINCO — metricstrip global + tabla tipología en una sola sección (igual que V4)
  const sincoSection = sinco ? (() => {
    const hasSinExp = sinco.values.some(([, v]) => v === 'Sin exp.');
    const items = sinco.values.map(([l, v]) =>
      `<div class="metric"><b>${v}</b><small>${l}</small></div>`
    ).join('');
    const tipoRows = (sincoPorTipo && sincoPorTipo.length > 1)
      ? sincoPorTipo.map(({ tipologia, resumen: r }) => `<tr>
          <td>${esc(tipologia)}</td>
          <td class="cnt">${nf(r.totalVehiculos)}</td>
          <td class="cnt">${nf(r.vehiculosConSinco)}</td>
          <td class="cnt">${nf(r.totalSiniestros)}</td>
          <td class="num">${fmt2(r.antiguedadMedia)} a</td>
          <td class="num">${fmt2(r.siniestrosPorAnio)}</td>
          <td class="num">${fmtFreq(r.frecuencia)}</td>
        </tr>`).join('')
      : null;
    return `<section class="report-section section-break">
    <h2 class="sec-title">2 · Siniestralidad SINCO <em>Resumen global</em></h2>
    <div class="metricstrip">${items}</div>
    ${hasSinExp ? `<p class="method">Sin exposición válida: la frecuencia no puede interpretarse como 0 %.</p>` : ''}
    ${tipoRows ? `<table class="table">
      <thead><tr>
        <th>Tipología</th>
        <th class="cnt">Veh.</th><th class="cnt">SINCO</th><th class="cnt">Sin.</th>
        <th class="num">Antig.*</th><th class="num">Sin./año*</th><th class="num">Frec.*</th>
      </tr></thead>
      <tbody>${tipoRows}</tbody>
    </table>` : ''}
  </section>`;
  })() : '';

  const sincoPorTipoSection = '';

  // Daños Propios
  // Solo el número total de la flota (dato del corredor): una franja con la cifra y su explicación.
  const danosPropiosSection = danosPropiosPdf ? (() => {
    const [, total] = danosPropiosPdf.values[0] ?? ['', '0'];
    return `<section class="report-section section-break">
    <h2 class="sec-title">${sinco ? 3 : 2} · Daños propios <em>Total de la flota</em></h2>
    <div class="metricstrip" style="grid-template-columns:150px 1fr;align-items:center">
      <div class="metric"><b>${total}</b><small>Siniestros de daños propios</small></div>
      <div style="padding:8px 14px;font-size:9.5px;line-height:1.55">Número de siniestros de daños propios declarados para el conjunto de la flota. Es un dato global facilitado por el corredor: no se desglosa por vehículo.</div>
    </div>
  </section>`;
  })() : '';

  // Comparativa de primas
  const economyHtml = (totalSol && totalMmt) ? `<div class="economy">
    <div><small>Prima solicitada</small><strong>${fmtEur(totalSol)}</strong></div>
    <div><small>Prima MMT</small><strong>${fmtEur(totalMmt)}</strong></div>
    <div><small>Diferencia</small><strong class="${dif >= 0 ? 'pos' : 'neg'}">${dif >= 0 ? '+' : ''}${fmtEur(dif)}</strong></div>
    <div><small>Variación</small><strong class="${dif >= 0 ? 'pos' : 'neg'}">${totalSol ? (dif >= 0 ? '+' : '') + dec(pctDif, 1) + ' %' : '—'}</strong></div>
  </div>
  <p class="method">Diferencia calculada como prima dada (ORION base) menos prima pedida (corredor).</p>` : '';

  // La tabla de primas se pagina: cada página A4 admite ~14 filas sin desbordar el pie.
  // El TOTAL + economía solo aparecen en la última página de este bloque.
  const CPPRIMAS = 14;
  const primasRowsArr = primasSol.map((_, i) => i);
  const primaChunks: number[][] = [];
  for (let i = 0; i < primasRowsArr.length; i += CPPRIMAS) primaChunks.push(primasRowsArr.slice(i, i + CPPRIMAS));
  const buildPrimasSection = (chunk: number[], isLast: boolean, pageIdx: number, totalChunks: number) => {
    const rowsHtml = chunk.map(i => {
      const r = primasSol[i], mmt = mmtRows[i];
      const difRow = (mmt?.total ?? 0) - r.total;
      const difCls = difRow < 0 ? ' neg' : difRow > 0 ? ' pos' : '';
      return `<tr>
        <td><strong>${esc(r.tipo)}</strong><span class="minor">${esc(r.cob)}</span></td>
        <td class="cnt">${nf(r.count)}</td>
        <td class="num">${r.media ? fmtEur2(r.media) : '—'}</td>
        <td class="num">${r.total ? fmtEur(r.total) : '—'}</td>
        <td class="num">${mmt?.prima != null ? fmtEur2(mmt.prima) : '—'}</td>
        <td class="num">${mmt?.total != null ? fmtEur(mmt.total) : '—'}</td>
        <td class="num${difCls}">${mmt?.total != null ? (difRow >= 0 ? '+' : '') + fmtEur(difRow) : '—'}</td>
      </tr>`;
    }).join('');
    const totalRow = isLast ? `<tbody><tr class="total">
        <td>TOTAL</td>
        <td class="cnt">${nf(primasSol.reduce((a, r) => a + r.count, 0))}</td>
        <td class="num">—</td>
        <td class="num">${totalSol ? fmtEur(totalSol) : '—'}</td>
        <td class="num">—</td>
        <td class="num">${totalMmt ? fmtEur(totalMmt) : '—'}</td>
        <td class="num ${dif < 0 ? 'neg' : dif > 0 ? 'pos' : ''}">${totalMmt ? (dif >= 0 ? '+' : '') + fmtEur(dif) : '—'}</td>
      </tr></tbody>` : '';
    const cont = totalChunks > 1 ? ` <em>(${pageIdx + 1}/${totalChunks})</em>` : '';
    return `<section class="report-section section-break">
    <h2 class="sec-title">Comparativa de primas${cont} <em>Importes anuales</em></h2>
    <table class="table">
      <colgroup><col style="width:28%"><col style="width:7%"><col style="width:12%"><col style="width:13%"><col style="width:12%"><col style="width:13%"><col style="width:15%"></colgroup>
      <thead><tr>
        <th>Tipo y cobertura</th>
        <th class="cnt">Nº</th>
        <th class="num">Sol./veh.</th>
        <th class="num">Total sol.</th>
        <th class="num">MMT/veh.</th>
        <th class="num">Total MMT</th>
        <th class="num">Diferencia</th>
      </tr></thead>
      <tbody>${rowsHtml}</tbody>
      ${totalRow}
    </table>
    ${isLast ? economyHtml : ''}
  </section>`;
  };

  // Coverage — páginas dinámicas (máx 4 secciones por página)
  const CPCOV = 4;
  const covChunks: typeof cobAnexo[] = [];
  for (let i = 0; i < cobAnexo.length; i += CPCOV) covChunks.push(cobAnexo.slice(i, i + CPCOV));
  const hasPrimasData = primasSol.length > 0;
  const nPrimasPages = hasPrimasData ? primaChunks.length : 0;
  const totalPages = 1 + nPrimasPages + covChunks.length;

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Informe — ${esc(fleetName || header?.tomador || 'MMT Seguros')}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
:root{--ink:#18243a;--muted:#5d6b82;--line:#d6deea;--soft:#f7f9fd;--blue:#002F82;--tot:#eaf0fa;--green:#157858;--red:#b84b56}
html,body,.page,.page *{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important}
html{background:#e8ebef}
body{margin:0;font-family:Arial,Helvetica,sans-serif;color:var(--ink)}
.pages{padding:20px}
.page{width:210mm;height:297mm;background:#fff;margin:0 auto 20px;padding:11mm 12.5mm 20mm;box-shadow:0 7px 35px rgba(15,19,28,.15);position:relative;overflow:hidden;display:flex;flex-direction:column}
.ph{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid var(--blue);padding-bottom:7px;margin-bottom:12px}
.ph-l b{display:block;font-size:17px;font-weight:800;letter-spacing:.04em;color:var(--blue)}
.ph-l span{display:block;font-size:10px;color:var(--muted);margin-top:2px}
.ph-r{font-size:10px;color:var(--muted);text-align:right}
.ph.slim{padding-bottom:5px;margin-bottom:10px}
.ph.slim .ph-l{display:flex;gap:10px;align-items:baseline}
.ph.slim .ph-l b{font-size:12px}
.kicker{font-size:10px;letter-spacing:.18em;font-weight:750;color:var(--blue);margin:1px 0 5px}
.report-title{font-size:23px;line-height:1.1;letter-spacing:-.03em;margin:0 0 5px;font-weight:800;color:var(--ink)}
.subtitle{font-size:11px;color:var(--muted);margin:0}
.hero{display:flex;justify-content:space-between;gap:10px;margin-top:8px;margin-bottom:9px;padding:8px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.hero div{flex:1}
.hero small{display:block;text-transform:uppercase;color:var(--muted);font-size:9px;letter-spacing:.07em;font-weight:750;margin-bottom:5px}
.hero strong{font-size:12px;line-height:1.3;font-weight:700;color:var(--ink)}
.report-section{margin-top:6px}
.section-break{margin-top:12px}
.sec-title{font-size:14px;margin:0 0 7px;font-weight:780;letter-spacing:-.01em;display:flex;align-items:center;justify-content:space-between;color:var(--blue)}
.sec-title em{font-style:normal;font-size:10px;color:var(--muted);font-weight:normal}
.table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11.2px;line-height:1.32}
.table th{padding:8px 7px;background:var(--blue);font-size:9.6px;color:#fff;font-weight:750;text-align:left}
.table td{padding:8px 7px;border-bottom:1px solid var(--line);vertical-align:top;line-height:1.4;color:var(--ink);white-space:nowrap}
.table td:first-child{white-space:normal}
.table td.num,.table th.num{text-align:center;font-variant-numeric:tabular-nums}
.table td.cnt,.table th.cnt{text-align:center;font-variant-numeric:tabular-nums}
.table tbody tr:nth-child(even):not(.total) td{background:var(--soft)}
.table .total td{font-weight:800;background:var(--tot);border-top:1.5px solid var(--blue)}
.table td:first-child{font-weight:550}
.table td:first-child b{font-size:11px}
.minor{display:block;font-size:10px;color:var(--muted);margin-top:3px;line-height:1.35}
.metricstrip{display:grid;grid-template-columns:repeat(6,1fr);border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin:7px 0 9px;background:var(--soft)}
.metric{padding:8px 7px;border-right:1px solid var(--line)}
.metric:first-child{padding-left:0}
.metric:last-child{border:0}
.metric b{font-size:15px;display:block;line-height:1.2;color:var(--blue);white-space:nowrap}
.metric small{font-size:8.2px;text-transform:uppercase;letter-spacing:.035em;color:var(--muted);font-weight:740}
.economy{display:grid;grid-template-columns:repeat(4,1fr);border-top:1.3px solid var(--line);border-bottom:1.3px solid var(--line);margin-top:9px;background:var(--soft)}
.economy div{padding:9px 8px;border-right:1px solid var(--line)}
.economy div:first-child{padding-left:0}
.economy div:last-child{border:0}
.economy small{display:block;color:var(--muted);font-size:8.8px;text-transform:uppercase;font-weight:bold;margin-bottom:4px}
.economy strong{font-size:17px;font-variant-numeric:tabular-nums;color:var(--ink);white-space:nowrap}
.pos{color:var(--green)}.neg{color:var(--red)}
.method{font-size:9.2px;color:var(--muted);padding-top:6px}
.coverage-grid{display:grid;grid-template-columns:1fr 1fr;gap:7mm;align-content:start;margin-top:14px}
.coverage{border-top:2px solid var(--blue);padding-top:7px;break-inside:avoid}
.coverage h3{font-size:14px;margin:0 0 3px;font-weight:800;color:var(--ink)}
.coverage .type{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:9px;border-bottom:1px solid var(--line);padding-bottom:6px}
.coverage ul{padding:0;margin:0;list-style:none}
.coverage li{display:flex;gap:9px;align-items:flex-start;border-bottom:1px solid var(--line);padding:7px 0;font-size:11px;line-height:1.35;color:var(--ink)}
.coverage li::before{content:"";width:9px;flex:none;height:2px;background:var(--blue);margin-top:5px}
.note{border-left:3px solid var(--blue);background:var(--tot);color:#3a4a66;padding:9px 11px;font-size:10px;line-height:1.5;margin-top:13px}
.footer{position:absolute;bottom:8mm;left:12.5mm;right:12.5mm;border-top:1px solid var(--line);padding-top:7px;display:flex;justify-content:space-between;color:var(--muted);font-size:9px}
@media print{
  body{background:white}
  .pages{padding:0}
  .page{height:296mm;width:210mm;margin:0;box-shadow:none;break-after:page;page-break-after:always}
  .page:last-child{break-after:auto;page-break-after:auto}
}
</style>
</head><body>
<div class="pages">

<article class="page">
${brandrow(false)}
<div class="kicker">ANÁLISIS TÉCNICO DE FLOTAS</div>
<h1 class="report-title">${esc(fleetName || 'Informe de estudio de flota')}</h1>
<p class="subtitle">Composición del riesgo, siniestralidad y comparativa económica</p>
${heroHtml}
<section class="report-section">
  <h2 class="sec-title">1 · Composición de la flota <em>${nf(totalVehiculos)} vehículos informados</em></h2>
  <table class="table">
    <colgroup><col style="width:35%"><col style="width:9%">${pivot.cobs.map(() => `<col style="width:${Math.floor(56/Math.max(pivot.cobs.length,1))}%">`).join('')}</colgroup>
    <thead><tr>
      <th>Tipo</th>
      <th class="cnt">Nº Veh.</th>
      ${pivot.cobs.map(c => `<th class="cnt">${esc(c || '—')}</th>`).join('')}
    </tr></thead>
    <tbody>${pivotRows}</tbody>
    <tbody><tr class="total">
      <td>Total declarado</td>
      <td class="cnt"><b>${nf(totalVehiculos)}</b></td>
      ${pivotTotals}
    </tr></tbody>
  </table>
</section>
${sincoSection}
${sincoPorTipoSection}
${danosPropiosSection}
${sinco ? `<section class="report-section section-break">
  <h2 class="sec-title">Anexo · cómo se calcula</h2>
  <div class="note" style="margin-top:0;font-size:9px;line-height:1.7">
    <strong>Antigüedad media (*)</strong> = media de <em>Num_Anios_Asegurado</em> de los vehículos con consulta SINCO válida (código de retorno vacío o 0)<br>
    <strong>Siniestros por año (*)</strong> = &Sigma; siniestros &divide; antigüedad media<br>
    <strong>Frecuencia (*)</strong> = (siniestros por año &divide; vehículos con SINCO) &times; 100 %${sincoPorTipo && sincoPorTipo.length > 1 ? '<br><em>Por tipología: mismas fórmulas aplicadas a cada subgrupo de forma independiente. Las frecuencias parciales no son aditivas respecto al global porque cada tipología tiene su propia antigüedad media.</em>' : ''}
  </div>
</section>` : ''}
<div class="footer"${escObs ? ' style="flex-direction:column;gap:4px"' : ''}>
  ${escObs ? `<div style="font-style:italic;color:#7a8594;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9px">Obs.: ${escObs}</div>` : ''}
  <div style="display:flex;justify-content:space-between;width:100%">
    <span>Documento confidencial</span>
    <span>Página 1 de ${totalPages}</span>
  </div>
</div>
</article>

${primaChunks.map((chunk, pi) => `<article class="page">
${brandrow(true)}
<div class="kicker">ANÁLISIS ECONÓMICO</div>
<h1 class="report-title">${esc(fleetName || 'Comparativa de primas')}</h1>
${pi === 0 ? `<p class="subtitle">Importes anuales — Prima solicitada (corredor) vs Prima MMT (ORION base)</p>` : ''}
${buildPrimasSection(chunk, pi === primaChunks.length - 1, pi, primaChunks.length)}
<div class="footer">
  <span>Documento confidencial</span>
  <span>Página ${2 + pi} de ${totalPages}</span>
</div>
</article>`).join('')}

${covChunks.map((chunk, ci) => `<article class="page">
${brandrow(true)}
<div class="kicker">ANEXO DE CONDICIONES</div>
<h1 class="report-title">${esc(fleetName || 'Coberturas del estudio')}</h1>
${ci === 0 ? `<p class="subtitle">Relación de garantías declaradas según modalidad y tipología. Las condiciones definitivas corresponden a la póliza emitida.</p>` : ''}
<div class="coverage-grid">
  ${chunk.map(({ titulo, tipologias, garantias }) => `<section class="coverage">
    <h3>${esc(titulo)}</h3>
    ${tipologias && tipologias.length > 0 ? `<div class="type">${esc(tipologias.join(' · '))}</div>` : ''}
    <ul>${garantias.map(g => `<li>${esc(g)}</li>`).join('')}</ul>
  </section>`).join('')}
</div>
${ci === covChunks.length - 1 ? `<div class="note">Las coberturas mostradas proceden del informe de referencia aportado. Condiciones sujetas a la póliza definitiva emitida por MMT Seguros.</div>` : ''}
<div class="footer">
  <span>Documento confidencial</span>
  <span>Página ${2 + nPrimasPages + ci} de ${totalPages}</span>
</div>
</article>`).join('\n')}

</div>
</body></html>`;
}

// ─── OverrideMatricula ───────────────────────────────────────────────────────
// Buscador por matrícula + selector de cobertura para cambiar la cobertura solicitada
// de un vehículo concreto. Al aplicar, el cambio se propaga a trabajoRows y recorre
// toda la cadena de cálculos (tipoCobGrupos, primasSol, mmtRows, ConfigCoberturas).

function OverrideMatricula({
  trabajoRows, pivotCobs, onApply,
}: {
  trabajoRows: Record<string, string>[];
  pivotCobs: string[];
  onApply: (matricula: string, patch: Record<string, string>) => void;
}) {
  const [query, setQuery] = useState('');
  const [nuevaCob, setNuevaCob] = useState('');
  const [aviso, setAviso] = useState('');

  const sugerencias = useMemo(() => {
    const vals = new Set<string>();
    pivotCobs.forEach(c => c && vals.add(c));
    PRODUCTOS.forEach(p => vals.add(p.etiquetaHoja));
    return [...vals].sort();
  }, [pivotCobs]);

  const matches = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    return trabajoRows
      .filter(r => (r['matricula'] ?? '').toUpperCase().includes(q))
      .slice(0, 8);
  }, [trabajoRows, query]);

  const aplicarA = (matricula: string) => {
    if (!nuevaCob.trim()) { setAviso('Elige una cobertura antes de aplicar.'); return; }
    onApply(matricula, { coberturas_solicitadas: nuevaCob.trim() });
    setAviso(`Cobertura de ${matricula.toUpperCase()} actualizada a «${nuevaCob.trim()}».`);
  };

  return (
    <section className="cfgcob paper wide" aria-label="Cambiar cobertura por matrícula" style={{ marginTop: 14 }}>
      <div className="sh" style={{ marginBottom: 10 }}>
        <div>
          <h3 className="cfgh">Cambiar cobertura por matrícula</h3>
          <p>Busca una matrícula para cambiar su cobertura solicitada. La prima del grupo se recalcula al aplicar.</p>
        </div>
      </div>
      <div className="cfgbar" style={{ gap: 10, flexWrap: 'wrap' }}>
        <label className="cfgl" style={{ flex: '1 1 220px' }}>Matrícula
          <input
            className="inp" type="text" placeholder="ej. 1234ABC"
            value={query}
            onChange={e => { setQuery(e.target.value); setAviso(''); }}
            autoComplete="off"
          />
        </label>
        <label className="cfgl" style={{ flex: '1 1 260px' }}>Nueva cobertura
          <input
            className="inp" type="text" list="override-cob-sug" placeholder="ej. Todo Riesgo con Franquicia"
            value={nuevaCob}
            onChange={e => setNuevaCob(e.target.value)}
          />
          <datalist id="override-cob-sug">
            {sugerencias.map(s => <option key={s} value={s} />)}
          </datalist>
        </label>
      </div>
      {matches.length > 0 && (
        <div className="xwrap" style={{ marginTop: 10 }}>
          <table className="xg cfgt">
            <thead>
              <tr>
                <th>Matrícula</th><th>Tipología</th><th>Cobertura actual</th><th className="n"></th>
              </tr>
            </thead>
            <tbody>
              {matches.map(r => (
                <tr key={r['matricula']}>
                  <td><b>{(r['matricula'] ?? '').toUpperCase()}</b></td>
                  <td>{r['tipo_vehiculo'] || '—'}</td>
                  <td>{r['coberturas_solicitadas'] || '—'}</td>
                  <td className="n">
                    <button
                      type="button" className="mini pri"
                      onClick={() => aplicarA(r['matricula'] ?? '')}
                      disabled={!nuevaCob.trim()}
                    >Aplicar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.trim() && matches.length === 0 && (
        <div className="cfgaviso" role="status">Sin matrículas que coincidan con «{query.trim()}».</div>
      )}
      {aviso && <div className="cfgaviso" role="status">{aviso}</div>}
    </section>
  );
}

// ─── HojaInforme ─────────────────────────────────────────────────────────────

export default function HojaInforme({
  header, carpetaNombre,
  trabajoRows, coberturas, sincoResultRows, sincoManual, sincoGlobal,
  primasMmtValues, onPrimasMmtChange, configCoberturas, onConfigCoberturasChange, onTrabajoRowChange, tarifaFlota, corredorLabel, corredorNombre, corredorComercial, danosPropios, observacion,
  onActualizarPrimas, actualizandoPrimas,
}: Props) {

  // ── Pivot tipo × cobertura ──────────────────────────────────────────────────
  const pivot = useMemo(() => {
    const tipos = new Set<string>();
    const cobs  = new Set<string>();
    const counts: Record<string, Record<string, number>> = {};
    trabajoRows.forEach((r, i) => {
      if (!r['matricula']?.trim()) return;
      const tipo = r['tipo_vehiculo'] || 'Sin tipo';
      const cob  = coberturas[i]?.cobertura || r['coberturas_solicitadas'] || 'Sin cobertura';
      tipos.add(tipo); cobs.add(cob);
      if (!counts[tipo]) counts[tipo] = {};
      counts[tipo][cob] = (counts[tipo][cob] ?? 0) + 1;
    });
    return { tipos: Array.from(tipos), cobs: Array.from(cobs), counts };
  }, [trabajoRows, coberturas]);

  const totalVehiculos = trabajoRows.filter(r => r['matricula']?.trim()).length;

  // ── Fecha vencimiento — header o fallback a primera fila con valor ───────────
  const fechaVctoDisplay = useMemo(() => {
    const raw = header?.fechaVencimiento?.trim()
      || trabajoRows.find(r => r['matricula']?.trim() && r['fecha_vencimiento']?.trim())?.[  'fecha_vencimiento']?.trim()
      || null;
    return raw ? fmtDateField(raw) : null;
  }, [header, trabajoRows]);

  // ── Ámbito ──────────────────────────────────────────────────────────────────
  const ambito = useMemo(() => {
    const rows = trabajoRows.filter(r => r['matricula']?.trim());
    const getAmb = (r: Record<string, string>) => (r['ambito'] || r['ámbito'] || '').toLowerCase();
    // Clasificación mutuamente excluyente: si contiene "int" → internacional; resto nacional.
    // Antes se filtraba con .includes('nac') y .includes('int') por separado y una celda
    // tipo "nacional/internacional" se contaba en los dos (bug "44 nac + 44 int" para 44 totales).
    let internacional = 0;
    let nacional = 0;
    for (const r of rows) {
      const a = getAmb(r);
      if (a.includes('int')) internacional++;
      else nacional++;  // nacional por defecto (si no hay dato, el negocio es Nacional)
    }
    const label: string | null = internacional > 0
      ? (nacional > 0 ? 'Mixto' : 'Internacional')
      : (rows.length > 0 ? 'Nacional' : null);
    return { nacional, internacional, sinDato: 0, label };
  }, [trabajoRows]);

  // ── Tomadores ────────────────────────────────────────────────────────────────
  const tomadores = useMemo(() => {
    const set = new Set<string>();
    trabajoRows.filter(r => r['matricula']?.trim()).forEach(r => {
      const t = (r['tomador'] ?? '').trim();
      if (t) set.add(t.toUpperCase());
    });
    return set;
  }, [trabajoRows]);

  // ── ADR ─────────────────────────────────────────────────────────────────────
  const adrActivo = useMemo(() => {
    const rows = trabajoRows.filter(r => r['matricula']?.trim());
    return rows.some(r => (r['adr'] || '').toLowerCase().includes('s'));
  }, [trabajoRows]);

  // ── SINCO ────────────────────────────────────────────────────────────────────
  const resumenAuto   = useMemo(() => sincoResultRows.length > 0 ? consolidarSinco(sincoResultRows) : null, [sincoResultRows]);
  const resumenManual = useMemo(() => {
    if (sincoManual.length === 0) return null;
    const recs = sincoManual
      .filter(e => e.num_siniestros > 0 || e.fec_ini_cobertura || e.codigo_retorno)
      .map(e => ({ num_siniestros: String(e.num_siniestros), fec_ini_cobertura: e.fec_ini_cobertura, codigo_retorno: e.codigo_retorno }));
    return recs.length > 0 ? consolidarSinco(recs) : null;
  }, [sincoManual]);

  const hasSincoData = resumenAuto !== null || resumenManual !== null || sincoGlobal !== null;

  const sincoPorTipo = useMemo(
    () => sincoResultRows.length > 0 ? consolidarSincoPorTipo(sincoResultRows, trabajoRows) : [],
    [sincoResultRows, trabajoRows],
  );

  // ── Motor ORION — solo estados (handler y constantes se declaran post tipoCobGrupos)
  type OrionTecnicaDetalle = {
    garantia: string;
    prima_tecnica_veh: number;
    tipo: 'rc_ajustado_sinco' | 'rc_referencia_mmt' | 'prima_mmt_referencia';
    ratio_sinco: number | null;
    nota: string;
  };
  type OrionResult = {
    estado: 'calculado' | 'revisar' | 'no_calculable' | 'error' | 'sin_datos';
    coste_total_grupo: number;
    coste_por_vehiculo: number | null;
    prima_orientativa_mmt_veh: number | null;
    prima_orientativa_mmt_grupo: number | null;
    prima_mmt_parcial: boolean;
    prima_tecnica_orion_veh: number | null;
    prima_tecnica_orion_grupo: number | null;
    prima_tecnica_parcial: boolean;
    prima_tecnica_sin_datos: string[];
    prima_tecnica_detalle: OrionTecnicaDetalle[];
    prima_orion_grupo: number | null;
    prima_orion_veh: number | null;
    advertencias: string[];
    grupos: { garantia: string; detalle: Record<string, unknown> }[];
    tipologia_mmt: string;
    fecha_foto: string;
    pendientes: string[];
    sinco_freq_usado: number | null;
  };

  const [orionResults, setOrionResults] = useState<Record<string, OrionResult | null>>({});
  const [orionLoading, setOrionLoading] = useState(false);
  const [orionExpanded, setOrionExpanded] = useState<Record<string, boolean>>({});
  const [pdfLoading, setPdfLoading] = useState(false);

  // ── Daños Propios ────────────────────────────────────────────────────────────
  const danosPropiosItems = useMemo((): [string, string][] | null => {
    if (!danosPropios?.mostrarEnInforme) return null;
    // Solo el total de la flota: sin frecuencia (no se sabe cuántos tiene cada vehículo)
    return [['Daños propios · total de la flota', nf(danosPropios.numSiniestros ?? 0)]];
  }, [danosPropios]);

  // ── Primas agrupadas ─────────────────────────────────────────────────────────
  const isYes = (v?: string) => { const u = (v ?? '').trim().toUpperCase(); return u !== '' && u !== 'NO' && u !== 'N' && u !== '0'; };

  // Grupos (tipología × cobertura solicitada) para el configurador de coberturas, con lo que pidió el corredor
  const gruposConfig = useMemo<GrupoConfig[]>(() => {
    const out: Record<string, GrupoConfig> = {};
    trabajoRows.filter(r => r['matricula']?.trim()).forEach(r => {
      const tipoNorm = normTipo(r['tipo_vehiculo'] || '');
      const cob = r['coberturas_solicitadas'] || 'Sin cobertura';
      const key = `${tipoNorm}||${cob}`;
      if (!out[key]) out[key] = { key, tipoNorm, cob, count: 0, filas: [] };
      out[key].count++;
      out[key].filas.push({
        frq: r['frq'],
        lunas: r['lunas'],
        animales: r['animales'],
        asistencia: r['asistencia'],
        seguro_conductor: r['seguro_conductor'],
        ambito: r['ambito'],
      });
    });
    return Object.values(out);
  }, [trabajoRows]);

  // Configuración efectiva por grupo: la confirmada o, si no hay, la propuesta inferida de la plantilla.
  // Garantiza que lo que se muestra en el configurador manda sobre los cálculos de este informe.
  const configEfectivos = useMemo<Record<string, ConfigCobertura>>(() => {
    const out: Record<string, ConfigCobertura> = {};
    for (const g of gruposConfig) {
      const tipoKey = tipoKeyDesdeEtiqueta(g.tipoNorm);
      const guardada = normalizarConfig(tipoKey, configCoberturas?.[g.key]);
      if (guardada) { out[g.key] = guardada; continue; }
      const propuesta = inferirConfig(tipoKey, g.cob, g.filas);
      if (propuesta) out[g.key] = propuesta;
    }
    return out;
  }, [gruposConfig, configCoberturas]);

  const tipoCobGrupos = useMemo(() => {
    const grupos: Record<string, { tipo: string; cob: string; cobLabel: string; cobMotor: string; count: number; sumaSol: number; hasAsistencia: boolean; hasLunas: boolean; hasAnimales: boolean; hasSeguroConductor: boolean }> = {};
    trabajoRows.filter(r => r['matricula']?.trim()).forEach(r => {
      const tipo = normTipo(r['tipo_vehiculo'] || '');
      const cob  = r['coberturas_solicitadas'] || 'Sin cobertura';
      const key  = `${tipo}||${cob}`;                                  // clave estable para saved primas
      const prima = parseFloat(r['prima_referencia'] ?? '');
      const cfg = configEfectivos[key];

      if (!grupos[key]) {
        // Cuando hay config efectiva (guardada o propuesta), prima sobre lo que pidió el corredor:
        // label = producto + franquicia; cobMotor = etiqueta del catálogo; extras vienen del propio config.
        if (cfg) {
          const tipoKey = tipoKeyDesdeEtiqueta(tipo);
          const prod = PRODUCTO_DEF[cfg.producto];
          const ofRow = aOfertaRow(tipoKey, cfg);
          const extrasCfg: string[] = [];
          const hasLunasCfg = ofRow.lunas === 'Sí';
          const hasAsistenciaCfg = ofRow.asistencia !== 'no' && ofRow.asistencia !== '';
          const hasAnimalesCfg = ofRow.animales === 'true';
          if (hasLunasCfg) extrasCfg.push('LUNAS');
          if (hasAsistenciaCfg) extrasCfg.push('ASISTENCIA');
          if (hasAnimalesCfg) extrasCfg.push('ANIMALES');
          const baseLabel = cfg.franquicia ? `${prod.label} · ${cfg.franquicia}€` : prod.label;
          grupos[key] = {
            tipo, cob,
            cobLabel: extrasCfg.length > 0 ? `${baseLabel} (${extrasCfg.join(', ')})` : baseLabel,
            cobMotor: prod.etiquetaHoja,
            count: 0, sumaSol: 0,
            hasAsistencia: hasAsistenciaCfg, hasLunas: hasLunasCfg, hasAnimales: hasAnimalesCfg,
            hasSeguroConductor: false,
          };
        } else {
          grupos[key] = { tipo, cob, cobLabel: cob, cobMotor: cob, count: 0, sumaSol: 0, hasAsistencia: false, hasLunas: false, hasAnimales: false, hasSeguroConductor: false };
        }
      }

      // Si no hay config efectiva, caer al modo original: leer extras por fila de la plantilla.
      if (!cfg) {
        const extras: string[] = [];
        if (isYes(r['lunas']))            { extras.push('LUNAS');           grupos[key].hasLunas = true; }
        if (isYes(r['asistencia']))       { extras.push('ASISTENCIA');      grupos[key].hasAsistencia = true; }
        if (isYes(r['animales']))         { extras.push('ANIMALES');        grupos[key].hasAnimales = true; }
        if (isYes(r['seguro_conductor'])) { extras.push('SEGURO CONDUCTOR');grupos[key].hasSeguroConductor = true; }
        if (extras.length > 0) grupos[key].cobLabel = `${cob} (${extras.join(', ')})`;
      } else if (isYes(r['seguro_conductor'])) {
        // Seguro del conductor: no está en el catálogo de productos, lo mantenemos por fila
        grupos[key].hasSeguroConductor = true;
      }
      grupos[key].count++;
      if (!isNaN(prima)) grupos[key].sumaSol += prima;
    });
    return grupos;
  }, [trabajoRows, configEfectivos]);

  // ── Motor ORION — constantes y handler (post tipoCobGrupos) ─────────────────
  const ORION_TO_MMT: Record<string, string> = {
    'CABEZA TRACTORA':         'TRACTOCAMION',
    'SEMIRREMOLQUE':           'REMOLQUE-SEMI',
    'CAMION RIGIDO':           'CAMION',
    'FURGONETA':               'FURGON',
    'TURISMO':                 'TRUISMOS -1000',
    'DERIVADO DE TURISMO':     'DERIVADO DE TURISMO',
    'DERIVADO DE TODOTERRENO': 'DERIVADO TT',
    'MOTOCICLETA':             'MOTOCICLETAS',
    'FURGON PESADO':           'FURGON PESADO',
    'CAMION LIGERO':           'CAMION LIGERO',
    'DERIVADO TT':             'DERIVADO TT',
    'VH-AGRICOLA':             'VH-AGRICOLA',
    'VEHICULO INDUSTRIAL':     'VEHICULO INDUSTRIAL',
  };

  const TIPOLOGIA_DEF_MAP: Record<string, string> = {
    'TRACTOCAMION':       'DEFC_1', 'REMOLQUE-SEMI':      'DEFC_1', 'CAMION':           'DEFC_1',
    'FURGON PESADO':      'DEFC_1', 'VEHICULO INDUSTRIAL':'DEFC_1', 'VH-AGRICOLA':       'DEFC_1',
    'CAMION LIGERO':      'DEFA_1', 'FURGON':             'DEFA_1', 'TRUISMOS -1000':    'DEFA_1',
    'DERIVADO DE TURISMO':'DEFA_1', 'DERIVADO TT':        'DEFA_1', 'MOTOCICLETAS':      'DEFM_1',
  };
  const TIPOLOGIA_ROBO_MAP: Record<string, string | null> = {
    'TRACTOCAMION':       'ROBO_1', 'REMOLQUE-SEMI':      'ROBO_1', 'CAMION':            'ROBO_1',
    'CAMION LIGERO':      'ROBO_1', 'FURGON':             'ROBO_1', 'TRUISMOS -1000':    'ROBO_1',
    'DERIVADO DE TURISMO':'ROBO_1', 'DERIVADO TT':        'ROBO_1', 'MOTOCICLETAS':      'ROBOM_1',
    'FURGON PESADO':      null,     'VEHICULO INDUSTRIAL': null,     'VH-AGRICOLA':       null,
  };

  // Devuelve { garantias: id_cobertura[] para el motor, pendientes: string[] sin datos calculables }
  // LCE_1 es el proxy estadístico de Asistencia en Viaje (AV) en mmt_stats para:
  //   REMOLQUE-SEMI, FURGON, TRUISMOS -1000 → coste histórico MMT = 0 (cero siniestros en todas las fotos)
  // Para otras tipologías (TRACTOCAMION, etc.) no existe LCE_1 → pendiente real.
  const TIPOLOGIAS_CON_LCE_1 = new Set(['REMOLQUE-SEMI', 'FURGON', 'TRUISMOS -1000']);
  const cobToGarantias = (cob: string, mmtTip: string, hasLunas: boolean, hasAsistencia: boolean): { garantias: string[]; pendientes: string[] } => {
    const v = cob.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const defCob  = TIPOLOGIA_DEF_MAP[mmtTip]  ?? 'DEFC_1';
    const roboCob = TIPOLOGIA_ROBO_MAP[mmtTip] ?? null;
    const lunasArr    = hasLunas ? ['LUN_1'] : [];
    const roboArr     = roboCob  ? [roboCob] : [];
    const pendientes: string[] = [];
    const asistenciaArr: string[] = [];
    if (hasAsistencia) {
      if (TIPOLOGIAS_CON_LCE_1.has(mmtTip)) {
        asistenciaArr.push('LCE_1');
        pendientes.push('LCE_1 = Subsidio por Paralización del vehículo — usado como proxy de AV; equivalencia con producto AV completo no documentada');
      } else {
        pendientes.push(`AV — Asistencia en Viaje (sin datos en mmt_stats para ${mmtTip})`);
      }
    }
    if (v.includes('todo') || v.includes('franquicia') || v.includes('riesgo'))
      return { garantias: ['RCO_1', 'RCO_2', defCob, ...lunasArr, ...roboArr, 'INC_1', 'DP_1', ...asistenciaArr], pendientes };
    if (v.includes('amplia'))
      return { garantias: ['RCO_1', 'RCO_2', defCob, ...lunasArr, ...roboArr, 'INC_1', ...asistenciaArr], pendientes };
    return { garantias: ['RCO_1', 'RCO_2', defCob, ...lunasArr, ...asistenciaArr], pendientes };
  };

  const handleCalcularOrion = useCallback(async () => {
    setOrionLoading(true);
    const nuevosResultados: Record<string, OrionResult | null> = {};

    // Leer foto_activa desde motor_params; caer a 202609 si el motor no responde
    let fecha_foto = '202609';
    try {
      const paramsRes = await fetch('/api/flotas/motor?resource=params');
      if (paramsRes.ok) {
        const paramsData = await paramsRes.json();
        const fp = (paramsData.params ?? []).find((p: { clave: string; valor: string | null }) => p.clave === 'foto_activa');
        if (fp?.valor) fecha_foto = fp.valor;
      }
    } catch { /* usar fallback */ }

    for (const [key, g] of Object.entries(tipoCobGrupos)) {
      const mmtTip = ORION_TO_MMT[g.tipo];
      if (!mmtTip) {
        nuevosResultados[key] = {
          estado: 'sin_datos', coste_total_grupo: 0, coste_por_vehiculo: null,
          prima_orientativa_mmt_veh: null, prima_orientativa_mmt_grupo: null, prima_mmt_parcial: false,
          prima_tecnica_orion_veh: null, prima_tecnica_orion_grupo: null,
          prima_tecnica_parcial: false, prima_tecnica_sin_datos: [], prima_tecnica_detalle: [],
          prima_orion_grupo: null, prima_orion_veh: null,
          advertencias: [`Tipología '${g.tipo}' sin mapeo MMT definido`],
          grupos: [], tipologia_mmt: '', fecha_foto,
          pendientes: [], sinco_freq_usado: null,
        };
        continue;
      }

      const sincoEntry = sincoPorTipo.find(
        s => s.tipologia.toUpperCase().trim() === g.tipo.toUpperCase().trim()
      );
      const sinco_freq = sincoEntry?.resumen.frecuencia ?? null;
      const sinco_n_exposicion = sincoEntry
        ? (sincoEntry.resumen.vehiculosConExposicion * sincoEntry.resumen.antiguedadMedia) || null
        : null;
      const { garantias, pendientes } = cobToGarantias(g.cobMotor || g.cob, mmtTip, g.hasLunas, g.hasAsistencia);

      try {
        const res = await fetch('/api/flotas/motor', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'diagnostico',
            tipologia_mmt: mmtTip,
            n_vehiculos: g.count,
            sinco_freq,
            sinco_n_exposicion,
            coberturas: garantias,
            fecha_foto,
            prima_solicitada_veh: g.count > 0 && g.sumaSol > 0 ? g.sumaSol / g.count : null,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        nuevosResultados[key] = { ...data, tipologia_mmt: mmtTip, pendientes, sinco_freq_usado: sinco_freq };
      } catch (e) {
        nuevosResultados[key] = {
          estado: 'error', coste_total_grupo: 0, coste_por_vehiculo: null,
          prima_orientativa_mmt_veh: null, prima_orientativa_mmt_grupo: null, prima_mmt_parcial: false,
          prima_tecnica_orion_veh: null, prima_tecnica_orion_grupo: null,
          prima_tecnica_parcial: false, prima_tecnica_sin_datos: [], prima_tecnica_detalle: [],
          prima_orion_grupo: null, prima_orion_veh: null,
          advertencias: [`Error al consultar motor: ${String(e)}`],
          grupos: [], tipologia_mmt: mmtTip, fecha_foto,
          pendientes, sinco_freq_usado: sinco_freq,
        };
      }
    }

    setOrionResults(nuevosResultados);
    setOrionLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipoCobGrupos, sincoPorTipo]);

  const primasSol = useMemo(() =>
    Object.entries(tipoCobGrupos).map(([key, g]) => ({
      key, tipo: g.tipo, cob: g.cobLabel, count: g.count,
      media: g.count > 0 ? g.sumaSol / g.count : 0,
      total: g.sumaSol,
    })),
  [tipoCobGrupos]);

  // ── Anexo de coberturas ───────────────────────────────────────────────────────
  const BASE_GARANTIAS = [
    'Responsabilidad civil obligatoria',
    'Responsabilidad civil voluntaria (hasta 50 millones)',
    'Defensa jurídica y reclamación de daños',
    'Seguro del Conductor (22.550 €)',
  ];

  const cobAnexo = useMemo(() => {
    const TIPOS_REMOLQUE = new Set(['SEMIRREMOLQUE', 'REMOLQUE']);
    const BASE_NO_CONDUCTOR = BASE_GARANTIAS.filter(g => !g.includes('Conductor'));
    type CobEntry = { nonRem: Set<string>; rem: Set<string>; hasLunas: boolean; hasAnimales: boolean; hasSeguroConductor: boolean };
    const makeCobMap = () => new Map<string, CobEntry>();
    const cobMapSin = makeCobMap();
    const cobMapCon = makeCobMap();
    // Filas con coberturas confirmadas en el configurador: el anexo sale del catálogo único
    const porCfg = new Map<string, { titulo: string; tipologias: Set<string>; garantias: string[]; orden: number }>();
    const ORDEN: Record<ConfigCobertura['producto'], number> = { terceros: 0, terceros_ampliado: 1, todo_riesgo: 2, moto_terceros: 3, moto_ampliado: 4 };
    const BASE: Record<ConfigCobertura['producto'], string> = { terceros: 'Terceros', terceros_ampliado: 'Terceros ampliado', todo_riesgo: 'Todo riesgo con franquicia', moto_terceros: 'Terceros', moto_ampliado: 'Terceros ampliado con franquicia' };
    const gobernada = new Set<string>();
    trabajoRows.filter(r => r['matricula']?.trim()).forEach(r => {
      const tipoNorm = normTipo(r['tipo_vehiculo'] || '');
      const clave = `${tipoNorm}||${r['coberturas_solicitadas'] || 'Sin cobertura'}`;
      const tipoK = tipoKeyDesdeEtiqueta(tipoNorm);
      const cfg = normalizarConfig(tipoK, configCoberturas?.[clave]);
      if (!cfg) return;
      gobernada.add(r['matricula']);
      const garantias = garantiasOferta(tipoK, cfg);
      const titulo = cfg.franquicia ? `${BASE[cfg.producto]} ${nf(cfg.franquicia)} €` : BASE[cfg.producto];
      const sig = `${titulo}|${garantias.join('|')}`;
      const e = porCfg.get(sig) ?? { titulo, tipologias: new Set<string>(), garantias, orden: ORDEN[cfg.producto] };
      e.tipologias.add(tipoNorm.charAt(0) + tipoNorm.slice(1).toLowerCase());
      porCfg.set(sig, e);
    });
    trabajoRows.filter(r => r['matricula']?.trim() && !gobernada.has(r['matricula'])).forEach(r => {
      const cob = r['coberturas_solicitadas'] || '';
      if (!cob) return;
      const tipo = normTipo(r['tipo_vehiculo'] || '');
      const isRem = TIPOS_REMOLQUE.has(tipo);
      const hasLunas = !isRem && isYes(r['lunas']);
      const hasAnimales = isYes(r['animales']);
      const hasSeguroConductor = !isRem && isYes(r['seguro_conductor']);
      const cobKey = `${cob}||${hasLunas ? 'lunas' : 'no_lunas'}||${hasAnimales ? 'anim' : 'no_anim'}||${hasSeguroConductor ? 'cond' : 'no_cond'}`;
      const targetMap = isYes(r['asistencia']) ? cobMapCon : cobMapSin;
      if (!targetMap.has(cobKey)) targetMap.set(cobKey, { nonRem: new Set(), rem: new Set(), hasLunas, hasAnimales, hasSeguroConductor });
      const entry = targetMap.get(cobKey)!;
      // propagate extras if any vehicle in this cobKey group has them
      if (hasAnimales) entry.hasAnimales = true;
      if (hasSeguroConductor) entry.hasSeguroConductor = true;
      const tip = tipo.charAt(0).toUpperCase() + tipo.slice(1).toLowerCase();
      if (isRem) entry.rem.add(tip);
      else entry.nonRem.add(tip);
    });
    const result: { titulo: string; tipologias: string[]; garantias: string[] }[] = [];
    const seen = new Set<string>();
    const buildEntries = (cobMap: Map<string, CobEntry>, asistGar: string[]) => {
      cobMap.forEach(({ nonRem, rem, hasLunas, hasAnimales, hasSeguroConductor }, cobKey) => {
        const rawCob = cobKey.split('||')[0];
        const v = rawCob.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        let key = '';
        if (v.includes('todo') || v.includes('franquicia') || v.includes('riesgo')) key = 'tr';
        else if (v.includes('amplia')) key = 'ta';
        else if (v.includes('tercero')) key = 't';
        if (!key) return;
        const lunasGar = hasLunas ? ['Lunas'] : [];
        const animalesGar = hasAnimales ? ['Animales'] : [];
        const conductorGar = hasSeguroConductor ? ['Seguro del Conductor'] : [];
        const keyFull = key + (hasLunas ? '_l' : '') + (asistGar.length ? '_asist' : '') + (hasAnimales ? '_anim' : '') + (hasSeguroConductor ? '_cond' : '');
        if (nonRem.size > 0 && !seen.has(keyFull)) {
          seen.add(keyFull);
          const tipologias = [...nonRem];
          if (key === 't') result.push({ titulo: 'Terceros', tipologias, garantias: [...BASE_GARANTIAS, ...lunasGar, ...animalesGar, ...conductorGar, ...asistGar] });
          else if (key === 'ta') result.push({ titulo: 'Terceros Ampliado', tipologias, garantias: [...BASE_GARANTIAS, 'Lunas', 'Robo', 'Incendio', ...animalesGar, ...conductorGar, ...asistGar] });
          else if (key === 'tr') result.push({ titulo: 'Todo Riesgo con Franquicia', tipologias, garantias: [...BASE_GARANTIAS, 'Lunas', 'Robo', 'Incendio', 'Daños propios con franquicia', ...animalesGar, ...conductorGar, ...asistGar] });
        }
        if (rem.size > 0 && !seen.has(keyFull + '_rem')) {
          seen.add(keyFull + '_rem');
          const tipologias = [...rem];
          if (key === 't') result.push({ titulo: 'Terceros — Remolques', tipologias, garantias: [...BASE_NO_CONDUCTOR, ...animalesGar, ...asistGar] });
          else if (key === 'ta') result.push({ titulo: 'Terceros Ampliado — Remolques', tipologias, garantias: [...BASE_NO_CONDUCTOR, 'Robo', 'Incendio', ...animalesGar, ...asistGar] });
          else if (key === 'tr') result.push({ titulo: 'Todo Riesgo — Remolques', tipologias, garantias: [...BASE_NO_CONDUCTOR, 'Robo', 'Incendio', 'Daños propios con franquicia', ...animalesGar, ...asistGar] });
        }
      });
    };
    buildEntries(cobMapSin, []);
    buildEntries(cobMapCon, ['Asistencia en Viaje']);
    // Dedup: mismo título+tipologías puede aparecer de cobMapSin y cobMapCon; conservar el de más garantías
    const dedupMap = new Map<string, typeof result[0]>();
    for (const entry of result) {
      const k = `${entry.titulo}||${[...entry.tipologias].sort().join(',')}`;
      const prev = dedupMap.get(k);
      if (!prev || entry.garantias.length > prev.garantias.length) dedupMap.set(k, entry);
    }
    const titleOrder: Record<string, number> = { 'Terceros': 0, 'Terceros — Remolques': 1, 'Terceros Ampliado': 2, 'Terceros Ampliado — Remolques': 3, 'Todo Riesgo con Franquicia': 4, 'Todo Riesgo — Remolques': 5 };
    const legacy = [...dedupMap.values()].sort((a, b) => (titleOrder[a.titulo] ?? 9) - (titleOrder[b.titulo] ?? 9));
    const nuevas = [...porCfg.values()].sort((a, b) => a.orden - b.orden || a.titulo.localeCompare(b.titulo))
      .map(e => ({ titulo: e.titulo, tipologias: [...e.tipologias], garantias: e.garantias }));
    return [...nuevas, ...legacy];
  }, [trabajoRows, configCoberturas]);

  // ── Defaults tarifa ───────────────────────────────────────────────────────────
  const tarifaDefaults = useMemo(() => {
    if (!tarifaFlota?.length) return {};
    const d: Record<string, number> = {};
    for (const t of tarifaFlota) {
      if (!t.tipo || !t.precio) continue;
      for (const [key, g] of Object.entries(tipoCobGrupos)) {
        if (normTipo(t.tipo) === g.tipo && (!t.cobertura || t.cobertura === g.cob)) d[key] = t.precio;
      }
    }
    return d;
  }, [tarifaFlota, tipoCobGrupos]);

  // ── Defaults desde oferta (oferta_prima_mmt) — prioridad máxima sobre tarifa ──
  const ofertaDefaults = useMemo(() => {
    const d: Record<string, number> = {};
    trabajoRows.filter(r => r['matricula']?.trim()).forEach((r, i) => {
      const tipo = normTipo(r['tipo_vehiculo'] || '');
      const cob  = r['coberturas_solicitadas'] || 'Sin cobertura';
      const key  = `${tipo}||${cob}`;
      if (key in d) return;
      const mmt = coberturas[i]?.primaMmt;
      if (mmt != null && mmt > 0) d[key] = mmt;
    });
    return d;
  }, [trabajoRows, coberturas]);

  // ── Primas MMT ────────────────────────────────────────────────────────────────
  const [mmtInputs, setMmtInputs] = useState<Record<string, number>>(primasMmtValues ?? {});

  useEffect(() => {
    let base: Record<string, number> = {};
    const hasSaved = primasMmtValues && Object.keys(primasMmtValues).length > 0;

    if (hasSaved) {
      base = { ...primasMmtValues };
    } else if (Object.keys(ofertaDefaults).length > 0) {
      base = { ...ofertaDefaults };
    } else if (Object.keys(tarifaDefaults).length > 0) {
      base = { ...tarifaDefaults };
    }

    if (Object.keys(base).length > 0) {
      setMmtInputs(base);
      if (!hasSaved) onPrimasMmtChange?.(base);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primasMmtValues, ofertaDefaults, tarifaDefaults]);

  const handleMmtChange = (key: string, value: string) => {
    const num = parseFloat(value);
    const updated = { ...mmtInputs };
    if (value === '' || isNaN(num)) delete updated[key]; else updated[key] = num;
    setMmtInputs(updated);
    onPrimasMmtChange?.(updated);
  };

  const mmtRows = useMemo(() =>
    Object.entries(tipoCobGrupos).map(([key, g]) => {
      const prima = mmtInputs[key];
      return { key, tipo: g.tipo, cob: g.cobLabel, count: g.count, prima: prima ?? null, total: prima != null ? prima * g.count : null };
    }),
  [tipoCobGrupos, mmtInputs]);

  // ── Totales y diferencia ─────────────────────────────────────────────────────
  const totalSol = primasSol.reduce((a, r) => a + r.total, 0);
  const totalMmt = mmtRows.reduce((a, r) => a + (r.total ?? 0), 0);
  const dif      = totalMmt - totalSol;
  const pctDif   = totalSol > 0 ? (dif / totalSol) * 100 : 0;

  const difColor   = (d: number) => d < 0 ? '#dc2626' : d > 0 ? '#16a34a' : '#6b7280';
  const difBg      = (d: number) => d < 0 ? 'rgba(220,38,38,0.06)' : d > 0 ? 'rgba(22,163,74,0.06)' : 'transparent';

  // ── Recalcular primas MMT desde oferta/tarifa ─────────────────────────────────
  const handleRecalcPrimas = useCallback(() => {
    const newInputs: Record<string, number> = {};
    for (const key of Object.keys(tipoCobGrupos)) {
      if (ofertaDefaults[key] != null) newInputs[key] = ofertaDefaults[key];
      else if (tarifaDefaults[key] != null) newInputs[key] = tarifaDefaults[key];
    }
    setMmtInputs(newInputs);
    onPrimasMmtChange?.(newInputs);
  }, [tipoCobGrupos, ofertaDefaults, tarifaDefaults, onPrimasMmtChange]);

  // ── PDF ───────────────────────────────────────────────────────────────────────
  const handlePdf = useCallback(async () => {
    setPdfLoading(true);
    try {
    const logoSrc = await fetchLogoDataUrl();
    const r = resumenAuto ?? resumenManual;
    const sincoValues: [string, string][] | null = (() => {
      if (r) return [
        ['Vehículos', String(r.totalVehiculos)],
        ['Con SINCO',  String(r.vehiculosConSinco)],
        ['Siniestros', String(r.totalSiniestros)],
        ['Antigüedad media*', fmt2(r.antiguedadMedia) + ' años'],
        ['Sin./año*', fmt2(r.siniestrosPorAnio)],
        ['Frecuencia*', fmtFreq(r.frecuencia)],
      ];
      if (sincoGlobal) return [
        ['Siniestros', String(sincoGlobal.siniestrosTotales)],
        ['Años exp.', fmt2(sincoGlobal.anyosExperiencia)],
        ['Frecuencia', fmtFreq(sincoGlobal.frecuencia)],
      ];
      return null;
    })();

    const danosPropiosPdfValues: [string, string][] | null = (() => {
      if (!danosPropios?.mostrarEnInforme) return null;
      return [['Siniestros de daños propios', nf(danosPropios.numSiniestros ?? 0)]];
    })();

    const html = buildPdfHtml({
      header,
      pivot,
      totalVehiculos,
      ambitoLabel: totalVehiculos > 0 ? (ambito.label ?? 'Nacional') : null,
      ambitoDesglose: totalVehiculos > 0 ? { nacional: ambito.nacional, internacional: ambito.internacional, sinDato: ambito.sinDato } : null,
      numTomadores: tomadores.size,
      adrActivo,
      sinco: sincoValues ? { label: 'SINCO', values: sincoValues } : null,
      danosPropiosPdf: danosPropiosPdfValues ? { values: danosPropiosPdfValues } : null,
      primasSol,
      mmtRows,
      corredorLabel,
      corredorNombre,
      corredorComercial,
      formaPago: header?.formaPago,
      cobAnexo,
      sincoPorTipo,
      fechaVctoDisplay,
      logoSrc,
      tomadoresArr: [...tomadores],
      carpetaNombre,
      observacion,
    });

    const w = window.open('', '_blank', 'width=860,height=700');
    if (!w) { setPdfLoading(false); return; }
    w.document.write(html);
    w.document.close();
    } finally {
      setPdfLoading(false);
    }
  }, [header, pivot, totalVehiculos, ambito, adrActivo, primasSol, mmtRows, resumenAuto, resumenManual, sincoGlobal, danosPropios, cobAnexo, sincoPorTipo, fechaVctoDisplay, corredorLabel, corredorNombre, corredorComercial]);

  // ── Detalle (panel lateral de los KPIs) ──────────────────────────────────────
  const [infKey, setInfKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const sincoItems = (() => {
    const r = resumenAuto ?? resumenManual;
    // Fix 18/11: NO incluir ['Vehículos', ...] aquí porque fuera (línea 1367) ya se renderiza
    // un botón explícito "Vehículos" antes del map → se duplicaba "Vehículos 44 / Vehículos 44".
    const items: [string, string, string?][] = r ? [
      ['Con SINCO', nf(r.vehiculosConSinco)],
      ['Siniestros', nf(r.totalSiniestros)],
      ['Antigüedad', `${fmt2(r.antiguedadMedia)} años`],
      ['Sin./año', fmt2(r.siniestrosPorAnio)],
      ['Frecuencia', fmtFreq(r.frecuencia)],
    ] : sincoGlobal ? [
      ['Siniestros', nf(sincoGlobal.siniestrosTotales)],
      ['Años exp.', `${fmt2(sincoGlobal.anyosExperiencia)} años`],
      ['Frecuencia', fmtFreq(sincoGlobal.frecuencia)],
    ] : [];
    return items;
  })();

  const infDetail = (k: string | null): DetailDrawerData | null => {
    if (!k) return null;
    const nPrimas = primasSol.length;
    const rowsTip = primasSol.map((p, i) => {
      const m = mmtRows[i];
      return { p, m };
    });
    switch (k) {
      case 'veh':
        return {
          over: 'Informe · Composición', title: 'Vehículos informados', desc: 'Vehículos con matrícula en Trabajo, por tipo.',
          stats: [['Vehículos', nf(totalVehiculos)], ['Ámbito', totalVehiculos > 0
            ? (ambito.nacional > 0 && ambito.internacional > 0
                ? `Nac ${nf(ambito.nacional)} · Int ${nf(ambito.internacional)}`
                : (ambito.label ?? 'Nacional'))
            : '—']],
          head: ['Tipo', 'Vehículos'],
          rows: pivot.tipos.map(t => [t, nf(pivot.cobs.reduce((a, c) => a + (pivot.counts[t]?.[c] ?? 0), 0))]),
          fx: [['Total', `Σ vehículos de cada tipo = ${nf(totalVehiculos)}`]],
        };
      case 'sol':
        return {
          over: 'Informe · Primas', title: 'Prima solicitada', desc: 'Prima que pide el corredor, por tipología y cobertura.',
          stats: [['Prima solicitada', fmtEur(totalSol)], ['Grupos', nf(nPrimas)]],
          head: ['Tipología y cobertura', 'Veh.', 'Sol./veh.', 'Total'],
          rows: primasSol.map(p => [`${p.tipo} · ${p.cob}`, nf(p.count), p.media ? fmtEur2(p.media) : '—', p.total ? fmtEur(p.total) : '—']),
          fx: [['Total por grupo', 'Prima solicitada por vehículo × Nº de vehículos (prima que pide el corredor)'], ['Prima solicitada total', `Σ totales de los grupos = ${fmtEur(totalSol)}`]],
        };
      case 'mmt':
        return {
          over: 'Informe · Primas', title: 'Prima MMT', desc: 'Prima base de ORION por tipología y cobertura.',
          stats: [['Prima MMT', fmtEur(totalMmt)], ['Grupos con prima', nf(mmtRows.filter(r => r.total != null).length)]],
          head: ['Tipología y cobertura', 'Veh.', 'MMT/veh.', 'Total'],
          rows: rowsTip.map(({ p, m }) => [`${p.tipo} · ${p.cob}`, nf(p.count), m?.prima != null ? fmtEur2(m.prima) : '—', m?.total != null ? fmtEur(m.total) : '—']),
          fx: [['Total por grupo', 'Prima MMT por vehículo × Nº de vehículos'], ['Prima MMT total', `Σ totales de los grupos = ${fmtEur(totalMmt)}`]],
        };
      case 'dif':
      case 'var':
        return {
          over: 'Informe · Primas', title: k === 'dif' ? 'Diferencia' : 'Variación', desc: 'Prima MMT (ORION base) frente a la pedida (corredor).',
          stats: [['Diferencia', `${dif >= 0 ? '+' : '−'}${fmtEur(Math.abs(dif))}`], ['Variación', signedPc(pctDif, 1)]],
          head: ['Tipología y cobertura', 'Solicitada', 'MMT', 'Diferencia'],
          rows: rowsTip.map(({ p, m }) => {
            const d = (m?.total ?? 0) - p.total;
            return [`${p.tipo} · ${p.cob}`, p.total ? fmtEur(p.total) : '—', m?.total != null ? fmtEur(m.total) : '—', m?.total != null ? `${d >= 0 ? '+' : '−'}${fmtEur(Math.abs(d))}` : '—'];
          }),
          fx: [
            ['Diferencia', `Prima MMT − Prima solicitada = ${fmtEur(totalMmt)} − ${fmtEur(totalSol)} = ${dif >= 0 ? '+' : '−'}${fmtEur(Math.abs(dif))}`],
            ['Variación', `Diferencia ÷ Prima solicitada × 100 = ${fmtEur(Math.abs(dif))} ÷ ${fmtEur(totalSol)} × 100 = ${signedPc(pctDif, 1)}`],
          ],
        };
      default:
        return null;
    }
  };

  const fechaHoy = today();
  const tomadorTitulo = (header?.tomador || carpetaNombre || 'Flota').toString();
  const interpretacion = `La flota de ${tomadorTitulo} se compone de ${nf(totalVehiculos)} vehículos${hasSincoData && sincoItems.length ? `, con una frecuencia de siniestralidad del ${fmtFreq((resumenAuto ?? resumenManual)?.frecuencia ?? sincoGlobal?.frecuencia ?? null)}` : ''}.${totalSol > 0 && totalMmt > 0 ? ` La prima MMT queda ${dif <= 0 ? 'por debajo' : 'por encima'} de la solicitada en ${fmtEur(Math.abs(dif))}.` : ''}`;

  // ── Render ────────────────────────────────────────────────────────────────────
  return (
    <div className="stepscroll custom-scrollbar">
      <div className="infbody">

        {/* ── Cabecera de paso ── */}
        <div className="sh" style={{ flexShrink: 0 }}>
          <div>
            <h2><b>06 ·</b>Informe</h2>
            <p>Análisis técnico de la flota, listo para descargar.</p>
          </div>
          <div className="acts">
            {onActualizarPrimas && (
              <button className="mini" onClick={onActualizarPrimas} disabled={actualizandoPrimas}
                title="Vuelve a leer la tarifa del Admin y recalcula las primas de este estudio. Las escritas a mano en la Oferta no se tocan.">
                {actualizandoPrimas ? 'Actualizando…' : 'Actualizar primas'}
              </button>
            )}
            <button className="mini" onClick={handleRecalcPrimas}
              title="Copia al informe las primas que hay ahora en la Oferta">
              Traer de la oferta
            </button>
            <button className="mini pri" onClick={handlePdf} disabled={pdfLoading}>
              {pdfLoading ? 'Generando…' : 'Descargar informe'}
            </button>
          </div>
        </div>

        {/* ── Configurador de coberturas por tipología ── */}
        <ConfigCoberturas grupos={gruposConfig} configs={configCoberturas ?? {}} onChange={cfg => onConfigCoberturasChange?.(cfg)} />

        {/* ── Override por matrícula ── */}
        {onTrabajoRowChange && <OverrideMatricula trabajoRows={trabajoRows} pivotCobs={pivot.cobs} onApply={onTrabajoRowChange} />}

        {/* ── Hoja del informe ── */}
        <article className="paper wide" aria-label="Vista previa del informe">
          <div className="ph">
            <div>
              <div className="cl">MMT Seguros</div>
              <div className="ref" style={{ textAlign: 'left' }}>Departamento Técnico</div>
            </div>
            <div className="ref">
              {corredorLabel && <div>{corredorLabel}</div>}
              <div>{fechaHoy}</div>
            </div>
          </div>

          <h3>{tomadorTitulo}</h3>
          <p>
            {[header?.cif ? `CIF ${header.cif}` : null, header?.actividad || null].filter(Boolean).join(' · ') || ' '}
          </p>
          <p>
            {[
              fechaVctoDisplay ? `Fecha de vencimiento: ${fechaVctoDisplay}` : null,
              `Nº de tomadores: ${nf(Math.max(1, tomadores.size))}`,
              totalVehiculos > 0
                ? (ambito.nacional > 0 && ambito.internacional > 0
                    ? `Ámbito: Nacional ${nf(ambito.nacional)} · Internacional ${nf(ambito.internacional)}`
                    : `Ámbito: ${ambito.label ?? 'Nacional'}`)
                : null,
              header?.formaPago ? `Forma de pago: ${header.formaPago}` : null,
              adrActivo ? 'ADR: sí' : null,
              corredorNombre ? `Correduría: ${corredorNombre}` : null,
              corredorComercial ? `Comercial: ${corredorComercial}` : null,
            ].filter(Boolean).join(' · ')}
          </p>

          <div className="kb">
            <button type="button" onClick={() => setInfKey('veh')}>
              <label>Vehículos</label>
              <strong>{nf(totalVehiculos)}</strong>
            </button>
            {sincoItems.map(([l, v]) => (
              <button key={l} type="button" style={{ cursor: 'default' }}>
                <label>{l}</label>
                <strong>{v}</strong>
              </button>
            ))}
          </div>
          {!hasSincoData && <p className="warnp">Falta importar SINCO (paso 05): la siniestralidad no aparece hasta entonces.</p>}

          {sincoPorTipo.length > 1 && (
            <>
              <h4>Siniestralidad por tipología</h4>
              <table>
                <thead><tr><th>Tipología</th><th>Veh.</th><th>Con SINCO</th><th>Siniestros</th><th>Antigüedad</th><th>Sin./año</th><th>Frecuencia</th></tr></thead>
                <tbody>
                  {sincoPorTipo.map(({ tipologia, resumen: r }) => (
                    <tr key={tipologia}>
                      <td>{tipologia}</td><td>{nf(r.totalVehiculos)}</td><td>{nf(r.vehiculosConSinco)}</td><td>{nf(r.totalSiniestros)}</td>
                      <td>{fmt2(r.antiguedadMedia)} años</td><td>{fmt2(r.siniestrosPorAnio)}</td><td>{fmtFreq(r.frecuencia)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {danosPropiosItems && (
            <>
              <h4>Daños propios</h4>
              <div className="kb">
                {danosPropiosItems.map(([l, v]) => (
                  <button key={l} type="button" style={{ cursor: 'default' }}><label>{l}</label><strong>{v}</strong></button>
                ))}
              </div>
            </>
          )}

          <h4>1 · Composición de la flota</h4>
          <table>
            <thead>
              <tr>
                <th>Tipología</th>
                {pivot.cobs.map(c => <th key={c}>{c || '—'}</th>)}
                <th>Nº veh.</th>
              </tr>
            </thead>
            <tbody>
              {pivot.tipos.map(tipo => {
                const total = pivot.cobs.reduce((a, c) => a + (pivot.counts[tipo]?.[c] ?? 0), 0);
                return (
                  <tr key={tipo}>
                    <td>{tipo}</td>
                    {pivot.cobs.map(c => <td key={c}>{nf(pivot.counts[tipo]?.[c] ?? 0)}</td>)}
                    <td>{nf(total)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                {pivot.cobs.map(c => <td key={c}>{nf(pivot.tipos.reduce((a, ti) => a + (pivot.counts[ti]?.[c] ?? 0), 0))}</td>)}
                <td>{nf(totalVehiculos)}</td>
              </tr>
            </tfoot>
          </table>

          <h4>2 · Comparativa de primas</h4>
          <table>
            <thead>
              <tr>
                <th>Tipología</th><th>Cobertura</th><th>Nº veh.</th><th>Prima solicitada</th><th>Total solicitada (*)</th>
                <th>Prima MMT</th><th>Total MMT (*)</th><th>Diferencia (*)</th>
              </tr>
            </thead>
            <tbody>
              {primasSol.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: '22px 0', color: '#586780' }}>Sin datos</td></tr>
              ) : primasSol.map((r, i) => {
                const mmt = mmtRows[i];
                const difRow = (mmt?.total ?? 0) - r.total;
                const hasDif = mmt?.total != null;
                const shown = draft[r.key] ?? (mmt?.prima != null ? String(mmt.prima).replace('.', ',') : '');
                return (
                  <tr key={r.key}>
                    <td>{r.tipo}</td>
                    <td>{r.cob}</td>
                    <td>{nf(r.count)}</td>
                    <td>{r.media ? fmtEur2(r.media) : '—'}</td>
                    <td>{r.total ? fmtEur(r.total) : '—'}</td>
                    <td>
                      <input
                        className="pm"
                        inputMode="decimal"
                        aria-label={`Prima MMT por vehículo · ${r.tipo} · ${r.cob}`}
                        value={shown}
                        placeholder="—"
                        onChange={e => {
                          const v = e.target.value.replace(/\./g, ',');
                          if (v === '' || /^\d*,?\d{0,2}$/.test(v)) {
                            setDraft(d => ({ ...d, [r.key]: v }));
                            handleMmtChange(r.key, v.replace(',', '.'));
                          }
                        }}
                        onBlur={() => setDraft(d => { const n = { ...d }; delete n[r.key]; return n; })}
                      />
                    </td>
                    <td>{hasDif ? fmtEur(mmt.total as number) : '—'}</td>
                    <td className={hasDif ? (difRow < 0 ? 'dif neg' : difRow > 0 ? 'dif pos' : 'dif') : 'dif'}>
                      {hasDif ? `${difRow >= 0 ? '+' : '−'}${fmtEur(Math.abs(difRow))}` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {primasSol.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>Total</td>
                  <td>{nf(primasSol.reduce((a, r) => a + r.count, 0))}</td>
                  <td />
                  <td>{totalSol ? fmtEur(totalSol) : '—'}</td>
                  <td />
                  <td>{mmtRows.some(r => r.total != null) ? fmtEur(totalMmt) : '—'}</td>
                  <td>{totalMmt ? `${dif >= 0 ? '+' : '−'}${fmtEur(Math.abs(dif))}` : '—'}</td>
                </tr>
              </tfoot>
            )}
          </table>
          <div className="edtools">
            <span>La prima MMT de cada fila es editable. Con fondo ámbar: distinta de la tarifa u oferta.</span>
          </div>

          {totalSol > 0 && totalMmt > 0 && (
            <div className="kb">
              <button type="button" onClick={() => setInfKey('sol')}><label>Prima solicitada total</label><strong>{fmtEur(totalSol)}</strong></button>
              <button type="button" onClick={() => setInfKey('mmt')}><label>Prima MMT total</label><strong>{fmtEur(totalMmt)}</strong></button>
              <button type="button" onClick={() => setInfKey('dif')}><label>Diferencia</label><strong>{dif >= 0 ? '+' : '−'}{fmtEur(Math.abs(dif))}</strong></button>
              <button type="button" onClick={() => setInfKey('var')}><label>Variación</label><strong>{signedPc(pctDif, 1)}</strong></button>
            </div>
          )}

          <h4>3 · Interpretación técnica</h4>
          <p>{interpretacion}</p>
          {observacion && <p>{observacion}</p>}

          <h4>4 · Anexo · cómo se calcula</h4>
          <div className="fxl">
            (*) Total solicitada = prima solicitada × Nº veh.<br />
            (*) Total MMT = prima MMT × Nº veh.<br />
            (*) Diferencia = Total MMT − Total solicitada{totalSol > 0 && totalMmt > 0 ? ` = ${fmtEur(totalMmt)} − ${fmtEur(totalSol)} = ${dif >= 0 ? '+' : '−'}${fmtEur(Math.abs(dif))}` : ''}
          </div>

          <div className="pf">
            <span>MMT Seguros · Documento confidencial</span>
            <span>{fechaHoy}</span>
          </div>
        </article>

        <DetailDrawer isOpen={infKey !== null} onClose={() => setInfKey(null)} data={infDetail(infKey)} />

        {/* ── Coste estimado ORION ────────────────────────────────────────── */}
        {Object.keys(orionResults).length > 0 && (() => {
          const fotoUsada = Object.values(orionResults).find(r => r?.fecha_foto)?.fecha_foto ?? '—';
          return (
          <Card title="Análisis ORION — Coste y Primas">
            <div style={tableWrapS}>
              <table style={{ minWidth: 560, width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: 'var(--t-line-soft)' }}>
                    {['Tipo vehículo', 'Coberturas', 'Nº', 'P.Sol./veh', 'P.MMT/veh', 'Coste ORION/veh', 'P.ORION/veh', 'Estado'].map(h =>
                      <th key={h} style={{ ...thS, color: 'var(--t-text-3)' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(tipoCobGrupos).map(([key, g]) => {
                    const r = orionResults[key];
                    if (!r) return null;

                    const estadoColor: Record<string, string> = {
                      calculado: '#16a34a', revisar: '#d97706', no_calculable: '#9ca3af',
                      sin_datos: '#9ca3af', error: '#dc2626',
                    };
                    const estadoLabel: Record<string, string> = {
                      calculado: 'Calculado', revisar: 'Revisar', no_calculable: 'Sin datos',
                      sin_datos: 'Sin datos', error: 'Error',
                    };

                    const expanded = orionExpanded[key] ?? false;
                    const primaSolVeh = g.count > 0 && g.sumaSol > 0 ? g.sumaSol / g.count : null;
                    const primaMmtVeh = mmtInputs[key] ?? null;

                    return (
                      <React.Fragment key={key}>
                        <tr style={{ borderBottom: expanded ? 'none' : '1px solid var(--t-line)' }}>
                          <td style={{ ...tdS, fontWeight: 600 }}>{g.tipo}</td>
                          <td style={{ ...tdS, fontSize: 11 }}>{g.cob}</td>
                          <td style={{ ...tdS, textAlign: 'center' }}>{g.count}</td>
                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: 'var(--t-text-3)' }}>
                            {primaSolVeh != null ? fmtEur2(primaSolVeh) : '—'}
                          </td>
                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: 'var(--t-blue)' }}>
                            {primaMmtVeh != null ? fmtEur2(primaMmtVeh) : '—'}
                          </td>
                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace' }}>
                            {r.coste_por_vehiculo != null ? fmtEur2(r.coste_por_vehiculo) : '—'}
                          </td>
                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: 'var(--t-text)' }}>
                            {r.prima_tecnica_orion_veh != null ? fmtEur2(r.prima_tecnica_orion_veh) : '—'}
                            {r.prima_tecnica_parcial && r.prima_tecnica_orion_veh != null && <span style={{ fontSize: 9, color: '#d97706' }}> *</span>}
                          </td>
                          <td style={{ ...tdS }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontSize: 10, fontWeight: 700, color: estadoColor[r.estado] ?? '#9ca3af' }}>
                                {estadoLabel[r.estado] ?? r.estado}
                              </span>
                              {(r.advertencias.length > 0 || r.grupos.length > 0) && (
                                <button
                                  onClick={() => setOrionExpanded(prev => ({ ...prev, [key]: !prev[key] }))}
                                  style={{
                                    fontSize: 9, fontWeight: 800, padding: '2px 8px', borderRadius: 4,
                                    background: 'var(--t-line-soft)', border: '1px solid var(--t-line)',
                                    color: 'var(--t-text-2)', cursor: 'pointer', textTransform: 'uppercase',
                                  }}>
                                  {expanded ? 'Cerrar' : 'Detalle'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {expanded && (
                          <tr style={{ borderBottom: '1px solid var(--t-line)' }}>
                            <td colSpan={7} style={{ padding: '8px 14px 14px', background: 'var(--t-line-soft)' }}>
                              <div style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--t-text-2)', marginBottom: 8 }}>
                                Análisis detallado ORION
                              </div>
                              {/* Comparativa cuatro primas: Sol / MMT oferta / Coste A / Prima MMT media B / Prima ORION C */}
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 6, marginBottom: 10 }}>
                                {[
                                  { label: 'Prima solicitada', val: primaSolVeh, col: '#6b7280', bg: '#f9fafb', note: 'Prima corredor' },
                                  { label: 'Prima ofertada MMT', val: primaMmtVeh, col: '#1d4ed8', bg: '#eff6ff', note: 'Oferta específica flota' },
                                ].map(({ label, val, col, bg, note }) => (
                                  <div key={label} style={{ background: bg, border: `1px solid ${col}33`, borderRadius: 6, padding: '8px 12px' }}>
                                    <div style={{ fontSize: 9, fontWeight: 800, color: col, textTransform: 'uppercase', marginBottom: 4 }}>{label}</div>
                                    <div style={{ fontSize: 15, fontWeight: 900, fontFamily: 'monospace', color: col }}>
                                      {val != null ? fmtEur2(val) : '—'}
                                    </div>
                                    <div style={{ fontSize: 9, color: '#9ca3af', marginTop: 2 }}>{note}</div>
                                  </div>
                                ))}
                              </div>
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6, marginBottom: 10 }}>
                                <div style={{ background: 'rgba(81,184,138,0.08)', border: '1px solid rgba(81,184,138,0.3)', borderRadius: 6, padding: '8px 12px' }}>
                                  <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--t-green)', textTransform: 'uppercase', marginBottom: 4 }}>A — Coste técnico</div>
                                  <div style={{ fontSize: 15, fontWeight: 900, fontFamily: 'monospace', color: 'var(--t-green)' }}>
                                    {r.coste_por_vehiculo != null ? fmtEur2(r.coste_por_vehiculo) : '—'}
                                  </div>
                                  <div style={{ fontSize: 9, color: 'var(--t-text-3)', marginTop: 2 }}>Siniestralidad histórica MMT</div>
                                </div>
                                <div style={{ background: 'rgba(233,165,75,0.08)', border: '1px solid rgba(233,165,75,0.3)', borderRadius: 6, padding: '8px 12px' }}>
                                  <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--t-amber)', textTransform: 'uppercase', marginBottom: 4 }}>
                                    B — Prima media MMT{r.prima_mmt_parcial ? ' *' : ''}
                                  </div>
                                  <div style={{ fontSize: 15, fontWeight: 900, fontFamily: 'monospace', color: 'var(--t-amber)' }}>
                                    {r.prima_orientativa_mmt_veh != null ? fmtEur2(r.prima_orientativa_mmt_veh) : '—'}
                                  </div>
                                  <div style={{ fontSize: 9, color: 'var(--t-text-3)', marginTop: 2 }}>
                                    {r.prima_mmt_parcial ? '* incompleta — hay coberturas sin dato' : 'Media mercado MMT por cobertura'}
                                  </div>
                                </div>
                                <div style={{ background: 'var(--t-line-soft)', border: '1px solid var(--t-line)', borderRadius: 6, padding: '8px 12px' }}>
                                  <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--t-blue)', textTransform: 'uppercase', marginBottom: 4 }}>
                                    Prima técnica ORION{r.prima_tecnica_parcial ? ' *' : ''}
                                  </div>
                                  <div style={{ fontSize: 15, fontWeight: 900, fontFamily: 'monospace', color: 'var(--t-blue)' }}>
                                    {r.prima_tecnica_orion_veh != null ? fmtEur2(r.prima_tecnica_orion_veh) : '—'}
                                  </div>
                                  <div style={{ fontSize: 9, color: '#9ca3af', marginTop: 2 }}>
                                    {r.prima_tecnica_orion_veh != null
                                      ? (r.sinco_freq_usado != null
                                          ? `RC ajustado SINCO (freq. ${fmtFreq(r.sinco_freq_usado)})`
                                          : 'Referencia MMT — sin SINCO válido')
                                      : '—'}
                                    {r.prima_tecnica_parcial ? ' · incompleta' : ''}
                                  </div>
                                </div>
                              </div>
                              {/* Interpretación técnica basada en números reales */}
                              {(() => {
                                const costVeh = r.coste_por_vehiculo;
                                const hasPending = r.pendientes && r.pendientes.length > 0;
                                if (costVeh == null || costVeh === 0) return null;
                                const lines: string[] = [];
                                // Fuente del cálculo RC
                                const rcGrp = r.grupos.find(gr => gr.garantia === 'RC');
                                const rcDetalle = rcGrp?.detalle as Record<string, unknown> | undefined;
                                const rcTipo = rcDetalle?.tipo as string | undefined;
                                const lrRco1  = rcDetalle?.lr_rco1  as number | null | undefined;
                                const mmtFreq = rcDetalle?.mmt_freq_rco1 as number | null | undefined;
                                if (rcTipo === 'rc_con_sinco') {
                                  const ratio = rcDetalle!.ratio_sinco as number;
                                  lines.push(`RC ajustado por SINCO (ratio ${ratio != null ? dec(ratio, 3) : '—'} vs media MMT). Las estadísticas del cliente inciden directamente en el coste.`);
                                } else {
                                  const freqStr = mmtFreq != null ? ` (freq. MMT: ${dec(mmtFreq * 100, 2)} % por vehículo y año)` : '';
                                  lines.push(`RC calculado sobre diagnóstico base MMT${freqStr}. Sin frecuencia SINCO con exposición válida para este grupo.`);
                                }
                                // Alerta LR excepcional en la foto activa
                                if (lrRco1 != null && lrRco1 > 1.5) {
                                  lines.push(`Alerta: la fotografía ${r.fecha_foto} tiene ratio de pérdida RC = ${dec(lrRco1 * 100, 0)} % (coste > prima). El período captura siniestros de coste excepcional. Las fotos anteriores pueden mostrar condiciones más moderadas.`);
                                }
                                // Option B: prima media MMT vs coste técnico
                                const pmMmt = r.prima_orientativa_mmt_veh;
                                if (pmMmt != null && costVeh != null) {
                                  if (costVeh > pmMmt * 1.5) {
                                    lines.push(`La prima media que cobra MMT por estas coberturas es ${fmtEur2(pmMmt)}/veh (B). El coste técnico ORION (${fmtEur2(costVeh)}) supera ese nivel porque la fotografía activa captura un período con siniestralidad anormalmente alta. Las fotos anteriores muestran costes mucho menores.`);
                                  } else if (pmMmt > costVeh * 1.3) {
                                    lines.push(`La prima media que cobra MMT por estas coberturas es ${fmtEur2(pmMmt)}/veh (B), ${dec((pmMmt/costVeh-1)*100, 0)} % por encima del coste técnico ORION (${fmtEur2(costVeh)}). La diferencia representa la carga comercial de MMT (gastos, comisión, margen).`);
                                  } else {
                                    lines.push(`Prima media MMT: ${fmtEur2(pmMmt)}/veh (B). Coste técnico ORION: ${fmtEur2(costVeh)}/veh (A). Ambos están en rango similar para la foto activa.`);
                                  }
                                }
                                // Relación coste/prima solicitada
                                if (primaSolVeh != null && primaSolVeh > 0) {
                                  const pct = (costVeh / primaSolVeh) * 100;
                                  if (pct >= 80) {
                                    lines.push(`El coste técnico estimado (${fmtEur2(costVeh)}) representa el ${dec(pct, 0)} % de la prima solicitada (${fmtEur2(primaSolVeh)}). Sin gastos ni margen incorporados, la prima solicitada puede ser insuficiente${hasPending ? ' — y el cálculo excluye garantías pendientes' : ''}.`);
                                  } else if (pct >= 40) {
                                    lines.push(`El coste técnico estimado (${fmtEur2(costVeh)}) es el ${dec(pct, 0)} % de la prima solicitada (${fmtEur2(primaSolVeh)}). El margen aparente no incluye gastos de estructura ni prima ORION final${hasPending ? ', y hay garantías pendientes de calcular' : ''}.`);
                                  } else {
                                    lines.push(`El coste técnico estimado (${fmtEur2(costVeh)}) es el ${dec(pct, 0)} % de la prima solicitada (${fmtEur2(primaSolVeh)})${hasPending ? '. Hay garantías contratadas sin estadísticas MMT que no están incluidas en el coste' : ''}.`);
                                  }
                                }
                                if (!lines.length) return null;
                                return (
                                  <div style={{ background: 'var(--t-line-soft)', border: '1px solid var(--t-line)', borderRadius: 6, padding: '6px 10px', marginBottom: 8 }}>
                                    <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--t-text-2)', textTransform: 'uppercase', marginBottom: 4 }}>Interpretación técnica</div>
                                    {lines.map((l, i) => <div key={i} style={{ fontSize: 11, color: 'var(--t-text)', marginBottom: 2 }}>• {l}</div>)}
                                  </div>
                                );
                              })()}
                              {/* Garantías pendientes sin datos calculables en mmt_stats */}
                              {r.pendientes && r.pendientes.length > 0 && (
                                <div style={{ background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 6, padding: '6px 10px', marginBottom: 8 }}>
                                  <div style={{ fontSize: 9, fontWeight: 800, color: '#b91c1c', textTransform: 'uppercase', marginBottom: 4 }}>Garantías contratadas sin datos en mmt_stats</div>
                                  {r.pendientes.map((p, i) => (
                                    <div key={i} style={{ fontSize: 11, color: '#7f1d1d' }}>• {p} — sin datos para calcular coste, no incluido en el total</div>
                                  ))}
                                </div>
                              )}
                              {/* Desglose parámetros */}
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 6, marginBottom: 8 }}>
                                {[
                                  ['Tipología MMT', r.tipologia_mmt || '—'],
                                  ['Foto estadística', r.fecha_foto || '—'],
                                  ['Vehículos grupo', String(g.count)],
                                  ['Frec. SINCO', fmtFreq(r.sinco_freq_usado)],
                                ].map(([l, v]) => (
                                  <div key={l} style={{ background: 'var(--t-bg)', border: '1px solid var(--t-line)', borderRadius: 6, padding: '6px 10px' }}>
                                    <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--t-text-3)', textTransform: 'uppercase' }}>{l}</div>
                                    <div style={{ fontSize: 13, fontWeight: 700, fontFamily: 'monospace', color: 'var(--t-text)' }}>{v}</div>
                                  </div>
                                ))}
                              </div>
                              {/* Tabla desglose por garantía */}
                              {r.grupos.length > 0 && (
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, marginBottom: 8 }}>
                                  <thead>
                                    <tr style={{ background: 'var(--t-line-soft)' }}>
                                      <th style={{ ...thS, fontSize: 10 }}>Garantía</th>
                                      <th style={{ ...thS, fontSize: 10, textAlign: 'right' }}>Coste (A)/veh.</th>
                                      <th style={{ ...thS, fontSize: 10, textAlign: 'right', color: 'var(--t-amber)' }}>Prima MMT (B)/veh.</th>
                                      <th style={{ ...thS, fontSize: 10, textAlign: 'right' }}>Total coste grupo</th>
                                      <th style={{ ...thS, fontSize: 10 }}>Fuente</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {r.grupos.map(gr => {
                                      const d = gr.detalle as Record<string, unknown>;
                                      const cosVeh = (d.coste_puro_veh ?? d.coste_rc_por_veh ?? d.coste_puro_rc_mmt_veh) as number | null;
                                      const cosGrp = (d.coste_grupo ?? d.escenario_alto_grupo ?? d.coste_rc_grupo_base) as number | null;
                                      const primaMmtGar = d.prima_mmt_veh as number | null | undefined;
                                      const tipo = String(d.tipo ?? '—');
                                      const fuenteLabel: Record<string, string> = {
                                        rc_con_sinco:       'RC + SINCO',
                                        rc_sin_sinco:       'RC base MMT',
                                        coste_historico_mmt:'Histórico MMT',
                                        cero_siniestros:    'MMT histórico = 0',
                                        no_calculable:      'Sin datos',
                                      };
                                      return (
                                        <tr key={gr.garantia} style={{ borderBottom: '1px solid var(--t-line)' }}>
                                          <td style={{ ...tdS, fontWeight: 700 }}>
                                            {COB_NOMBRES[gr.garantia] ?? gr.garantia}
                                            <span style={{ marginLeft: 4, fontSize: 9, color: '#9ca3af', fontWeight: 400 }}>{gr.garantia}</span>
                                          </td>
                                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace' }}>
                                            {cosVeh != null ? fmtEur2(cosVeh) : '—'}
                                          </td>
                                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: 'var(--t-amber)' }}>
                                            {primaMmtGar != null ? fmtEur2(primaMmtGar) : '—'}
                                          </td>
                                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace' }}>
                                            {cosGrp != null ? fmtEur(cosGrp) : '—'}
                                          </td>
                                          <td style={{ ...tdS, fontSize: 10, color: '#6b7280' }}>{fuenteLabel[tipo] ?? tipo}</td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              )}
                              {/* Historial RC multi-foto (contexto siniestralidad) */}
                              {(() => {
                                const rcGrp = r.grupos.find(gr => gr.garantia === 'RC');
                                const hist = (rcGrp?.detalle as Record<string,unknown>)?.rc_historial_fotos as {fecha_foto:string;coste_rc_veh:number;prima_mmt_rc_veh:number;lr_rco1:number|null;stros:number}[] | undefined;
                                if (!hist || hist.length <= 1) return null;
                                return (
                                  <div style={{ marginBottom: 8 }}>
                                    <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--t-text-2)', textTransform: 'uppercase', marginBottom: 4 }}>Historial RC por fotografía estadística</div>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
                                      <thead>
                                        <tr style={{ background: 'var(--t-line-soft)' }}>
                                          {['Foto', 'Coste RC/veh', 'Prima MMT RC/veh', 'LR%', 'Sinistros'].map(h =>
                                            <th key={h} style={{ ...thS, fontSize: 9, textAlign: h === 'Foto' ? 'left' : 'right' }}>{h}</th>
                                          )}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {hist.map(h => (
                                          <tr key={h.fecha_foto} style={{
                                            borderBottom: '1px solid #ede9fe',
                                            background: h.fecha_foto === r.fecha_foto ? 'var(--t-line-soft)' : undefined,
                                            fontWeight: h.fecha_foto === r.fecha_foto ? 700 : undefined,
                                          }}>
                                            <td style={tdS}>{h.fecha_foto}{h.fecha_foto === r.fecha_foto ? ' · actual' : ''}</td>
                                            <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace' }}>{fmtEur2(h.coste_rc_veh)}</td>
                                            <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: '#854d0e' }}>{fmtEur2(h.prima_mmt_rc_veh)}</td>
                                            <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: h.lr_rco1 != null && h.lr_rco1 > 1.5 ? '#dc2626' : undefined }}>
                                              {h.lr_rco1 != null ? `${dec(h.lr_rco1*100, 0)} %` : '—'}
                                            </td>
                                            <td style={{ ...tdS, textAlign: 'right' }}>{h.stros}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                );
                              })()}
                              {/* Desglose Prima técnica ORION */}
                              {r.prima_tecnica_detalle && r.prima_tecnica_detalle.length > 0 && (
                                <div style={{ marginBottom: 8 }}>
                                  <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--t-text-2)', textTransform: 'uppercase', marginBottom: 4 }}>
                                    Desglose Prima técnica ORION
                                    {r.prima_tecnica_parcial && <span style={{ color: '#d97706' }}> — incompleta</span>}
                                  </div>
                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
                                    <thead>
                                      <tr style={{ background: 'var(--t-line-soft)' }}>
                                        {['Garantía', 'Prima técnica/veh', 'Ratio SINCO', 'Método'].map(h =>
                                          <th key={h} style={{ ...thS, fontSize: 9, textAlign: h === 'Garantía' || h === 'Método' ? 'left' : 'right' }}>{h}</th>)}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {r.prima_tecnica_detalle.map(dt => (
                                        <tr key={dt.garantia} style={{ borderBottom: '1px solid var(--t-line)' }}>
                                          <td style={{ ...tdS, fontWeight: 700 }}>
                                            {COB_NOMBRES[dt.garantia] ?? dt.garantia}
                                            <span style={{ marginLeft: 4, fontSize: 9, color: '#9ca3af', fontWeight: 400 }}>{dt.garantia}</span>
                                          </td>
                                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: 'var(--t-blue)' }}>{fmtEur2(dt.prima_tecnica_veh)}</td>
                                          <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace' }}>
                                            {dt.ratio_sinco != null ? dec(dt.ratio_sinco, 3) : '—'}
                                          </td>
                                          <td style={{ ...tdS, fontSize: 9, color: '#6b7280', maxWidth: 220 }}>
                                            {dt.tipo === 'rc_ajustado_sinco' ? 'RC ajustado por freq. SINCO' :
                                             dt.tipo === 'rc_referencia_mmt' ? 'RC — referencia MMT sin SINCO' :
                                             'Prima media MMT (sin ajuste)'}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                  {r.prima_tecnica_sin_datos.length > 0 && (
                                    <div style={{ marginTop: 4 }}>
                                      {r.prima_tecnica_sin_datos.map((s, i) => (
                                        <div key={i} style={{ fontSize: 10, color: '#d97706' }}>• {s} — no incluido en el total</div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                              {/* Advertencias del motor */}
                              {r.advertencias.length > 0 && (
                                <div style={{ background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.3)', borderRadius: 6, padding: '6px 10px' }}>
                                  <div style={{ fontSize: 9, fontWeight: 800, color: '#92400e', textTransform: 'uppercase', marginBottom: 4 }}>Advertencias del motor</div>
                                  {r.advertencias.map((a, i) => (
                                    <div key={i} style={{ fontSize: 11, color: '#78350f' }}>• {a}</div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                  <tr style={{ borderTop: '2px solid var(--t-line)', background: 'var(--t-line-soft)', fontWeight: 900 }}>
                    <td colSpan={2} style={tdS}>Total coste estimado ORION</td>
                    <td style={{ ...tdS, textAlign: 'center' }}>{Object.values(tipoCobGrupos).reduce((a, g) => a + g.count, 0)}</td>
                    <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: 'var(--t-text-3)' }}>
                      {fmtEur(primasSol.reduce((a, p) => a + p.total, 0))}
                    </td>
                    <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: 'var(--t-blue)' }}>
                      {fmtEur(mmtRows.reduce((a, r) => a + (r.total ?? 0), 0))}
                    </td>
                    <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace' }}>
                      {fmtEur(Object.values(orionResults).reduce((a, r) => a + (r?.coste_total_grupo ?? 0), 0))}
                    </td>
                    <td style={{ ...tdS, textAlign: 'right', fontFamily: 'monospace', color: 'var(--t-text)' }}>
                      {(() => {
                        const tot = Object.values(orionResults).reduce((a, r) => a + (r?.prima_tecnica_orion_grupo ?? 0), 0);
                        return tot > 0 ? fmtEur(tot) : '—';
                      })()}
                    </td>
                    <td style={tdS} />
                  </tr>
                </tbody>
              </table>
              <div style={{ marginTop: 8, fontSize: 10, color: 'var(--t-text-3)', fontStyle: 'italic' }}>
                Prima técnica ORION = prima media MMT ajustada por frecuencia SINCO en RC cuando hay exposición válida.
                No incluye gastos ni margen. Cuando no hay SINCO, se muestra la referencia histórica MMT sin ajuste individual.
                Estadísticas MMT foto {fotoUsada}. El recálculo no modifica la prima solicitada ni la tarifa MMT.
              </div>
            </div>
          </Card>
          );
        })()}

      </div>
    </div>
  );
}

// ─── Card wrapper ─────────────────────────────────────────────────────────────

function Card({ title, desc, children, style }: { title: string; desc?: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ borderTop: '1px solid var(--t-line)', paddingTop: 14, width: '100%', minWidth: 0, boxSizing: 'border-box', flexShrink: 0, ...style }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14, gap: 20 }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 720, letterSpacing: '-0.025em', color: 'var(--t-text)' }}>{title}</h2>
        {desc && <span style={{ fontSize: 12.6, color: 'var(--t-text-2)', flexShrink: 0 }}>{desc}</span>}
      </div>
      {children}
    </div>
  );
}

const tableWrapS: React.CSSProperties = { overflowX: 'auto', WebkitOverflowScrolling: 'touch', width: '100%', boxSizing: 'border-box', border: '1px solid var(--t-line)', borderRadius: 7, background: 'var(--t-surface)' };
const thS: React.CSSProperties = { padding: '13px 16px', textAlign: 'left', fontSize: 11.6, fontWeight: 680, borderBottom: '1px solid var(--t-line)', color: 'var(--t-text-2)', letterSpacing: '0.02em', background: 'var(--t-head)', whiteSpace: 'nowrap' };
const tdS: React.CSSProperties = { padding: '15px 16px', fontSize: 13.8, color: 'var(--t-text)', borderTop: '1px solid var(--t-line)', verticalAlign: 'middle' };
