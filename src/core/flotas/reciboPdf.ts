// ─── «RECIBO DE COBRO DE PRIMAS» DE MMT EN PDF ───────────────────────────────
//
// Diseño elegido por el jefe el 14/12/2026 (versión V2): calco del recibo que se hacía a mano en Word,
// con todos los valores en una sola columna. Las posiciones están medidas sobre aquel PDF, en puntos,
// con «y» = línea base contada desde ARRIBA de la hoja A4.
//
// Los textos largos (corredor, domicilio, flota, tomador) bajan de línea dentro de su columna y empujan
// lo que viene detrás: nada se sale de la hoja.
//
// Módulo puro: recibe la página y las fuentes ya incrustadas (lo usa la ruta api/flotas/recibos/factura-pdf).

import { rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { formatMonedaES } from './recibos';

export interface DatosRecibo {
    numeroRecibo: string;
    corredor: { nombre: string; cif: string; domicilio: string };
    flota: string;
    tomador: { nombre: string; cif: string };
    periodoCobertura: { desde: string; hasta: string };
    formaPago: string;
    descripcionPeriodo: string;
    primaNeta: number;
    impuestos: number;
    importeTotal: number;
}

export interface RecursosRecibo { regular: PDFFont; bold: PDFFont; boldItalic: PDFFont; logo?: PDFImage | null }

/** Medidas del recibo (puntos). Las comparte la plantilla de Word (scripts/generate-factura-template.mjs). */
export const MEDIDAS_RECIBO = {
    ancho: 595.3, alto: 841.9,
    margen: 85.1,           // izquierdo y derecho
    xValor: 226.7,          // columna de los valores
    xImporteFin: 319,       // los importes acaban aquí (alineados a la derecha)
    xAsterisco: 333,        // «(*)» de cada importe
    xNotaTexto: 120.5,      // texto de la nota del pie
    paso: 22.5,             // de una fila a la siguiente
    pasoContinuacion: 13.6, // de una línea a su continuación cuando el texto no cabe
    cuerpo: 11,
} as const;

const AZUL_CLARO = rgb(0x44 / 255, 0x72 / 255, 0xc4 / 255);   // #4472C4 · datos de MMT
const AZUL_MARINO = rgb(0, 0x20 / 255, 0x60 / 255);            // #002060 · número de recibo
const NEGRO = rgb(0, 0, 0);

/** Parte un texto en líneas que caben en `ancho`; una palabra más ancha que la línea se corta por letras. */
export function partirTexto(texto: string, fuente: PDFFont, tam: number, ancho: number): string[] {
    const out: string[] = [];
    let linea = '';
    for (const palabra of String(texto ?? '').split(/\s+/).filter(Boolean)) {
        let p = palabra;
        while (fuente.widthOfTextAtSize(p, tam) > ancho && p.length > 1) {
            let k = p.length - 1;
            while (k > 1 && fuente.widthOfTextAtSize(p.slice(0, k), tam) > ancho) k--;
            if (linea) { out.push(linea); linea = ''; }
            out.push(p.slice(0, k));
            p = p.slice(k);
        }
        const prueba = linea ? `${linea} ${p}` : p;
        if (linea && fuente.widthOfTextAtSize(prueba, tam) > ancho) { out.push(linea); linea = p; } else linea = prueba;
    }
    if (linea) out.push(linea);
    return out.length > 0 ? out : [''];
}

/** La fuente solo lleva los caracteres del castellano: lo que no tenga se cambia por «?» en vez de romper el PDF. */
function limpio(s: unknown, fuente: PDFFont): string {
    const admitidos = new Set(fuente.getCharacterSet());
    return Array.from(String(s ?? '').replace(/[\r\n\t]+/g, ' ')).map(c => (admitidos.has(c.codePointAt(0)!) ? c : '?')).join('');
}

export function dibujarRecibo(page: PDFPage, datos: DatosRecibo, r: RecursosRecibo): void {
    const M = MEDIDAS_RECIBO;
    const H = page.getHeight();
    const IZQ = M.margen, DER = page.getWidth() - M.margen;
    const txt = (s: string, x: number, y: number, o: { tam?: number; fuente?: PDFFont; color?: ReturnType<typeof rgb> } = {}) =>
        page.drawText(s, { x, y: H - y, size: o.tam ?? M.cuerpo, font: o.fuente ?? r.regular, color: o.color ?? NEGRO });
    const subrayar = (x: number, y: number, ancho: number, grosor = 0.7, color = NEGRO) =>
        page.drawLine({ start: { x, y: H - y - 1.6 }, end: { x: x + ancho, y: H - y - 1.6 }, thickness: grosor, color });

    // Logo y datos de MMT
    if (r.logo) page.drawImage(r.logo, { x: 85.05, y: H - 83.75, width: 84.9, height: 41.25 });
    txt('MUTUA MMT SEGUROS, S.M DE SEGUROS A PRIMA FIJA', IZQ, 102.6, { tam: 10, color: AZUL_CLARO });
    txt('C/Trafalgar,11. 28010 Madrid. CIF: G28010817', IZQ + 2.3, 114.8, { tam: 10, color: AZUL_CLARO });

    // Nº Recibo: a la derecha, negrita cursiva azul marino, con «Nº Recibo» subrayado
    const etiqueta = 'Nº Recibo', resto = `: ${limpio(datos.numeroRecibo, r.boldItalic)}`;
    const wEtq = r.boldItalic.widthOfTextAtSize(etiqueta, 14), wResto = r.boldItalic.widthOfTextAtSize(resto, 14);
    const xNum = DER - wEtq - wResto;
    txt(etiqueta, xNum, 157.3, { tam: 14, fuente: r.boldItalic, color: AZUL_MARINO });
    subrayar(xNum, 157.3, wEtq, 0.9, AZUL_MARINO);
    txt(resto, xNum + wEtq, 157.3, { tam: 14, fuente: r.boldItalic, color: AZUL_MARINO });

    // Título
    const titulo = 'RECIBO DE COBRO DE PRIMAS:';
    txt(titulo, 155.9, 243.9, { tam: 16, fuente: r.bold });
    subrayar(155.9, 243.9, r.bold.widthOfTextAtSize(titulo, 16), 1.1);

    // Filas «etiqueta: valor»
    let y = 297.3;
    const fila = (etq: string, valor: string) => {
        txt(etq, IZQ, y);
        const lineas = partirTexto(limpio(valor, r.regular), r.regular, M.cuerpo, DER - M.xValor);
        lineas.forEach((l, i) => txt(l, M.xValor, y + i * M.pasoContinuacion));
        y += M.paso + (lineas.length - 1) * M.pasoContinuacion;
    };
    fila('Corredor:', datos.corredor.nombre);
    fila('CIF:', datos.corredor.cif);
    fila('Domicilio:', datos.corredor.domicilio);
    fila('Flota:', datos.flota);
    y += 2 * M.paso;                                   // dos líneas en blanco, como en el original
    fila('Tomador del seguro:', datos.tomador.nombre);
    fila('CIF:', datos.tomador.cif);
    fila('Período cobertura pólizas:', `${datos.periodoCobertura.desde} al ${datos.periodoCobertura.hasta}`);
    fila('Forma de pago:', datos.formaPago);
    y += 2 * M.paso;

    // Línea del periodo, subrayada
    for (const l of partirTexto(limpio(datos.descripcionPeriodo, r.regular), r.regular, M.cuerpo, DER - IZQ)) {
        txt(l, IZQ, y);
        subrayar(IZQ, y, r.regular.widthOfTextAtSize(l, M.cuerpo));
        y += M.pasoContinuacion;
    }
    y += M.paso - M.pasoContinuacion;

    // Importes: alineados a la derecha en su columna, cada uno con su «(*)»
    const importe = (etq: string, n: number) => {
        const s = formatMonedaES(Number(n) || 0);
        txt(etq, IZQ, y);
        txt(s, M.xImporteFin - r.regular.widthOfTextAtSize(s, M.cuerpo), y);
        txt('(*)', M.xAsterisco, y);
        y += M.paso;
    };
    importe('Importe Prima Neta:', datos.primaNeta);
    importe('Impuestos:', datos.impuestos);
    importe('Importe prima total:', datos.importeTotal);

    // Nota del pie: tres filas por debajo del total (en el original cae en y = 701,7)
    const yNota = y + 2 * M.paso;
    txt('(*)', IZQ, yNota);
    txt('Según documento anexo adjunto', M.xNotaTexto, yNota);
}
