// ─── LECTOR DE LA PLANTILLA DE FLOTA (Excel) ─────────────────────────────────
//
// Una sola forma de leer la plantilla: la usan AUTOMÁTICO (estudio) y PRE-EMISIÓN (actualizar datos).
// Cabeceras en la fila 5, datos desde la fila 6. La columna AÑO es el año de fabricación del vehículo.

export interface PlantillaLeida {
    /** filas con algún dato, con las claves de las cabeceras normalizadas (matricula, marca, anyo_fabricacion…) */
    filas: Record<string, string>[];
    /** texto de una celda cualquiera (fila y columna desde 0): para la cabecera de la flota */
    celda: (r: number, c: number) => string;
}

export async function leerPlantillaFlota(file: File): Promise<PlantillaLeida> {
    const XLSX = await import('xlsx');
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];

    // Convierte celda a string: fechas → dd/mm/yyyy, resto → texto formateado de Excel
    type XlsxCell = { t?: string; v?: unknown; w?: string };
    const cellStr = (cell: XlsxCell | undefined): string => {
        if (!cell) return '';
        if (cell.t === 'd' && cell.v instanceof Date) {
            return cell.v.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
        }
        // Numeric cells: use raw value to avoid locale-formatted thousands separators
        if (cell.t === 'n') return String(cell.v ?? '');
        return (cell.w ?? String(cell.v ?? '')).trim();
    };
    const celda = (r: number, c: number) => cellStr(ws[XLSX.utils.encode_cell({ r, c })] as XlsxCell | undefined);

    // Data starts at row 6 (1-indexed), headers at row 5
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    const headers: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = ws[XLSX.utils.encode_cell({ r: 4, c })] as XlsxCell | undefined;
        const clave = cell ? String(cell.v).toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') : `col_${c}`;
        // La columna AÑO de la plantilla («a_o» al quitar la Ñ) es el año de fabricación del vehículo: va antes que el de Silverdat
        headers.push(/^(a_o|ano|anyo)$/.test(clave) ? 'anyo_fabricacion' : clave);
    }

    const filas: Record<string, string>[] = [];
    for (let r = 5; r <= range.e.r; r++) {
        const row: Record<string, string> = {};
        let hasData = false;
        for (let c = range.s.c; c <= range.e.c; c++) {
            const val = celda(r, c);
            row[headers[c - range.s.c]] = val;
            if (val) hasData = true;
        }
        if (hasData) filas.push(row);
    }
    return { filas, celda };
}
