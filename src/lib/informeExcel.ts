// Informes descargables en Excel con la identidad de ORION (cabecera azul FF002F82, primera fila fija, filtros).
// Punto único para todos los «Descargar informe»: el formato y el saneado de celdas se deciden aquí.

export type FormatoCol = 'texto' | 'entero' | 'euros' | 'pct' | 'fecha';
export type Celda = string | number | Date | null | undefined;
export interface HojaInforme {
  nombre: string;                                            // nombre de la pestaña (máx. 31 caracteres)
  columnas: Array<{ t: string; w: number; f?: FormatoCol }>;
  filas: Celda[][];
  total?: Celda[];                                           // fila de totales, en negrita
}
export interface ResumenInforme {
  titulo: string;
  subtitulo?: string;                                        // p. ej. filtros aplicados
  datos: Array<[string, Celda, FormatoCol?]>;                // indicador → valor
}

const AZUL = 'FF002F82';
const FMT: Record<FormatoCol, string | undefined> = { texto: undefined, entero: '#,##0', euros: '#,##0.00 "€"', pct: '0.0" %"', fecha: 'dd/mm/yyyy' };

/** Un texto que empieza por = + - @ lo ejecutaría Excel como fórmula: se guarda como texto literal. */
export function celdaSegura(v: Celda): string | number | Date | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const s = String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

const nombreHoja = (n: string) => n.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
export const nombreFichero = (n: string) => n.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();

export async function descargarInformeExcel(fichero: string, resumen: ResumenInforme | null, hojas: HojaInforme[]): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ORION'; wb.created = new Date();

  if (resumen) {
    const ws = wb.addWorksheet('Resumen');
    ws.getColumn(1).width = 44; ws.getColumn(2).width = 26;
    const t = ws.addRow([celdaSegura(resumen.titulo)]); t.font = { bold: true, size: 15, color: { argb: AZUL } };
    if (resumen.subtitulo) { const s = ws.addRow([celdaSegura(resumen.subtitulo)]); s.font = { color: { argb: 'FF5B6472' } }; }
    const f = ws.addRow(['Generado el', new Date()]); f.getCell(2).numFmt = 'dd/mm/yyyy hh:mm'; f.getCell(2).alignment = { horizontal: 'left' };
    ws.addRow([]);
    const cab = ws.addRow(['INDICADOR', 'VALOR']);
    cab.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } }; });
    for (const [k, v, fmt] of resumen.datos) {
      const r = ws.addRow([celdaSegura(k), celdaSegura(v)]);
      const nf = FMT[fmt ?? (typeof v === 'number' ? 'entero' : 'texto')];
      if (nf) r.getCell(2).numFmt = nf;
      r.getCell(2).alignment = { horizontal: 'left' };
    }
  }

  for (const h of hojas) {
    const ws = wb.addWorksheet(nombreHoja(h.nombre));
    const cab = ws.addRow(h.columnas.map(c => c.t.toUpperCase()));
    cab.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } }; c.alignment = { vertical: 'middle' }; });
    const pinta = (vals: Celda[], negrita: boolean) => {
      const r = ws.addRow(h.columnas.map((_, i) => celdaSegura(vals[i])));
      h.columnas.forEach((c, i) => { const nf = FMT[c.f ?? 'texto']; if (nf) r.getCell(i + 1).numFmt = nf; });
      if (negrita) r.eachCell({ includeEmpty: true }, c => { c.font = { bold: true }; c.border = { top: { style: 'thin', color: { argb: AZUL } } }; });
    };
    for (const fila of h.filas) pinta(fila, false);
    if (h.total) pinta(h.total, true);
    h.columnas.forEach((c, i) => { ws.getColumn(i + 1).width = c.w; });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    if (h.filas.length > 0) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + h.filas.length, column: h.columnas.length } };
  }

  const { saveAs } = await import('file-saver');
  saveAs(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nombreFichero(fichero) + '.xlsx');
}

/** Fecha de hoy como AAAA-MM-DD en hora local (para nombres de fichero). */
export function hoyIso(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
