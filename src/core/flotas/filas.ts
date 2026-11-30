/* Utilidades sobre las filas de una flota (ORIGINAL, TRABAJO, SINCO, OFERTA). */

export type Fila = Record<string, string>;

const aTexto = (v: unknown): string =>
  v == null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);

/**
 * Garantiza que todos los valores de las filas son texto. Las hojas tratan cada dato como texto (.trim(), .toUpperCase()…)
 * y un número suelto (p. ej. las plazas que da Silverdat) rompía la pantalla. Si ya son todo texto devuelve EL MISMO
 * array, sin copiar: no provoca repintados ni guardados de más.
 */
export function filasTexto<T extends Fila>(filas: T[] | null | undefined): T[] {
  if (!Array.isArray(filas)) return [];
  let cambiadas: T[] | null = null;
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i];
    let limpia: Record<string, string> | null = null;
    if (f == null || typeof f !== 'object') limpia = {};
    else for (const k in f) {
      if (typeof (f as Record<string, unknown>)[k] !== 'string') {
        limpia = {};
        for (const k2 in f) limpia[k2] = aTexto((f as Record<string, unknown>)[k2]);
        break;
      }
    }
    if (limpia) { if (!cambiadas) cambiadas = filas.slice(); cambiadas[i] = limpia as T; }
  }
  return cambiadas ?? filas;
}

/** Matrícula comparable: sin espacios ni guiones, en mayúsculas. */
export const matriculaNorm = (m: unknown): string => String(m ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();

/** Matrícula de una fila, venga de TRABAJO/OFERTA (`matricula`) o del fichero de SINCO (`Matrícula`). */
export const matriculaDeFila = (f: Record<string, unknown>): string => matriculaNorm(f?.['matricula'] ?? f?.['Matrícula'] ?? f?.['Matricula']);

/** Deja solo las filas cuya matrícula sigue en la flota. Las filas sin matrícula se conservan. */
export function soloMatriculas<T extends Record<string, unknown>>(filas: T[] | null | undefined, quedan: Set<string>): T[] {
  const l = Array.isArray(filas) ? filas : [];
  const out = l.filter(f => { const m = matriculaDeFila(f); return m === '' || quedan.has(m); });
  return out.length === l.length ? l : out;
}

/** Igual, para los datos guardados por matrícula (ID de catálogo elegido, verificación…). */
export function soloClaves<V>(mapa: Record<string, V> | null | undefined, quedan: Set<string>): Record<string, V> | undefined {
  if (!mapa || typeof mapa !== 'object') return mapa ?? undefined;
  const claves = Object.keys(mapa);
  const fuera = claves.filter(k => !quedan.has(matriculaNorm(k)));
  if (fuera.length === 0) return mapa;
  const out: Record<string, V> = {};
  for (const k of claves) if (quedan.has(matriculaNorm(k))) out[k] = mapa[k];
  return out;
}
