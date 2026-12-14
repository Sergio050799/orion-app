/**
 * Script para generar la plantilla DOCX de factura con placeholders.
 * Un DOCX es un ZIP con XML — construimos el XML a mano.
 *
 * Diseño V2 (elegido por el jefe el 14/12/2026): calco del recibo que se hacía a mano, con todos los valores
 * en una sola columna. Las medidas son las mismas que usa el PDF (src/core/flotas/reciboPdf.ts → MEDIDAS_RECIBO).
 * Los textos largos bajan de línea dentro de la columna de valores (sangría francesa), no se salen de la hoja.
 *
 * Ejecutar: node scripts/generate-factura-template.mjs
 */
import PizZip from 'pizzip';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

// Leer logo y convertir a base64
const logoPath = join(rootDir, 'public', 'templates', 'factura_logo.jpeg');
const logoBytes = readFileSync(logoPath);
const logoBase64 = logoBytes.toString('base64');

// Dimensiones logo en EMU (1 inch = 914400 EMU)
// 84,9 × 41,25 pt, como en el recibo original (1 pt = 12700 EMU)
const logoWidthEMU = Math.round(84.9 * 12700);
const logoHeightEMU = Math.round(41.25 * 12700);

// Medidas en twips (1 pt = 20 twips), contadas desde el margen izquierdo (85,05 pt)
const tw = pt => Math.round(pt * 20);
const MARGEN = 85.05;
const COL_VALOR = tw(226.7 - MARGEN);      // columna de los valores
const COL_IMPORTE = tw(319 - MARGEN);      // los importes acaban aquí (tabulación derecha)
const COL_ASTERISCO = tw(333 - MARGEN);    // «(*)» de cada importe
const COL_NOTA = tw(120.5 - MARGEN);       // texto de la nota del pie
const TRAS_FILA = tw(9.07);                // separación entre filas: 22,5 pt de una a la siguiente

// Colores
const azulMMT = '4472C4';
const azulOscuro = '002060';
const negro = '000000';

// ─── XML Components ───────────────────────────────────────────────────────────

const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
</Types>`;

const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const wordRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.jpeg"/>
</Relationships>`;

const settings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:defaultTabStop w:val="720"/>
</w:settings>`;

const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="0" w:line="240" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
</w:styles>`;

// Helper: paragraph with runs
function p(runs, pProps = '') {
  const pPr = pProps ? `<w:pPr>${pProps}</w:pPr>` : '';
  return `<w:p>${pPr}${runs}</w:p>`;
}

// Helper: run with text
function r(text, rProps = '') {
  const rPr = rProps ? `<w:rPr>${rProps}</w:rPr>` : '';
  // Las tabulaciones van como <w:tab/> (un carácter de tabulación dentro de <w:t> no es fiable en todos los lectores)
  const trozos = text.split('\t').map(t => (t ? `<w:t xml:space="preserve">${escXml(t)}</w:t>` : ''));
  return `<w:r>${rPr}${trozos.join('<w:tab/>')}</w:r>`;
}

function escXml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Run properties helpers
const bold = '<w:b/>';
const italic = '<w:i/>';
const underline = '<w:u w:val="single"/>';
function color(c) { return `<w:color w:val="${c}"/>`; }
function sz(pt) { return `<w:sz w:val="${pt * 2}"/><w:szCs w:val="${pt * 2}"/>`; }

// Paragraph alignment
const alignRight = '<w:jc w:val="right"/>';
const alignLeft = '<w:jc w:val="left"/>';

// Horizontal line (border bottom on paragraph)
const hrBorder = '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="808080"/></w:pBdr>';

// Empty paragraph (spacer)
const spacer = p('');

// Logo inline image
const logoRun = `<w:r>
  <w:rPr/>
  <w:drawing>
    <wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
               distT="0" distB="0" distL="0" distR="0">
      <wp:extent cx="${logoWidthEMU}" cy="${logoHeightEMU}"/>
      <wp:docPr id="1" name="Logo MMT"/>
      <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:nvPicPr>
              <pic:cNvPr id="1" name="image1.jpeg"/>
              <pic:cNvPicPr/>
            </pic:nvPicPr>
            <pic:blipFill>
              <a:blip r:embed="rId3" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
              <a:stretch><a:fillRect/></a:stretch>
            </pic:blipFill>
            <pic:spPr>
              <a:xfrm>
                <a:off x="0" y="0"/>
                <a:ext cx="${logoWidthEMU}" cy="${logoHeightEMU}"/>
              </a:xfrm>
              <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            </pic:spPr>
          </pic:pic>
        </a:graphicData>
      </a:graphic>
    </wp:inline>
  </w:drawing>
</w:r>`;

// ─── Build document body ──────────────────────────────────────────────────────

// Párrafo «etiqueta ⇥ valor»: tabulación en la columna de valores y sangría francesa para que un valor largo
// continúe debajo, dentro de su columna.
const filaProps = (antes = 0) => `<w:tabs><w:tab w:val="left" w:pos="${COL_VALOR}"/></w:tabs>`
  + `<w:spacing w:before="${antes}" w:after="${TRAS_FILA}"/><w:ind w:left="${COL_VALOR}" w:hanging="${COL_VALOR}"/>`;
const fila = (etiqueta, valor, antes = 0) => p(r(`${etiqueta}\t${valor}`), filaProps(antes));
// Párrafo de importe: importe alineado a la derecha en su columna y «(*)» detrás
const importeProps = `<w:tabs><w:tab w:val="right" w:pos="${COL_IMPORTE}"/><w:tab w:val="left" w:pos="${COL_ASTERISCO}"/></w:tabs>`
  + `<w:spacing w:before="0" w:after="${TRAS_FILA}"/>`;
const importe = (etiqueta, valor) => p(r(`${etiqueta}\t${valor}\t(*)`), importeProps);
const BLOQUE = tw(54);   // dos filas en blanco entre bloques (Word no suma este espacio al de la fila anterior: se queda con el mayor)

const body = [
  // Logo
  p(logoRun, '<w:spacing w:before="0" w:after="0"/>'),
  // Datos de MMT — azul claro, 10 pt
  p(r('MUTUA MMT SEGUROS, S.M DE SEGUROS A PRIMA FIJA', `${color(azulMMT)}${sz(10)}`), `<w:spacing w:before="${tw(9.3)}" w:after="0"/>`),
  p(r(' C/Trafalgar,11. 28010 Madrid. CIF: G28010817', `${color(azulMMT)}${sz(10)}`), '<w:spacing w:before="0" w:after="0"/>'),
  // Nº Recibo — derecha, azul marino, negrita cursiva 14 pt; «Nº Recibo» subrayado
  p(
    r('Nº Recibo', `${bold}${italic}${underline}${color(azulOscuro)}${sz(14)}`)
    + r(': {numeroRecibo}', `${bold}${italic}${color(azulOscuro)}${sz(14)}`),
    `<w:spacing w:before="${tw(26.5)}" w:after="0"/>${alignRight}`
  ),
  // Título — negrita subrayada, 16 pt
  p(r('RECIBO DE COBRO DE PRIMAS:', `${bold}${underline}${color(negro)}${sz(16)}`),
    `<w:spacing w:before="${tw(67.6)}" w:after="0"/><w:ind w:left="${tw(155.9 - MARGEN)}"/>`),
  // Corredor y flota
  fila('Corredor:', '{corredor_nombre}', tw(38.8)),
  fila('CIF:', '{corredor_cif}'),
  fila('Domicilio:', '{corredor_domicilio}'),
  fila('Flota:', '{flota_nombre}'),
  // Tomador
  fila('Tomador del seguro:', '{tomador_nombre}', BLOQUE),
  fila('CIF:', '{tomador_cif}'),
  fila('Período cobertura pólizas:', '{periodo_desde} al {periodo_hasta}'),
  fila('Forma de pago:', '{forma_pago}'),
  // Periodo — subrayado
  p(r('{descripcion_periodo}', `${underline}`), `<w:spacing w:before="${BLOQUE}" w:after="${TRAS_FILA}"/>`),
  // Importes
  importe('Importe Prima Neta:', '{prima_neta}'),
  importe('Impuestos:', '{impuestos}'),
  importe('Importe prima total:', '{importe_total}'),
  // Nota
  p(r('(*)\tSegún documento anexo adjunto'), `<w:tabs><w:tab w:val="left" w:pos="${COL_NOTA}"/></w:tabs><w:spacing w:before="${BLOQUE}" w:after="0"/>`),
].join('\n');

const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${body}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="850" w:right="1701" w:bottom="1134" w:left="1701" w:header="0" w:footer="0" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

// ─── Assemble DOCX ────────────────────────────────────────────────────────────

const zip = new PizZip();
zip.file('[Content_Types].xml', contentTypes);
zip.file('_rels/.rels', rels);
zip.file('word/_rels/document.xml.rels', wordRels);
zip.file('word/document.xml', documentXml);
zip.file('word/styles.xml', styles);
zip.file('word/settings.xml', settings);
zip.file('word/media/image1.jpeg', logoBytes);

const outPath = join(rootDir, 'public', 'templates', 'factura_recibo.docx');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, zip.generate({ type: 'nodebuffer' }));

console.log(`Template generado: ${outPath}`);
console.log(`Tamaño: ${(readFileSync(outPath).length / 1024).toFixed(1)} KB`);
