import { NextRequest, NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { readFile } from "fs/promises";
import { join } from "path";
import { dibujarRecibo, MEDIDAS_RECIBO, type DatosRecibo } from "@/core/flotas/reciboPdf";

export const runtime = "nodejs";

// «Orion Recibo» = Carlito (mismas medidas que Calibri, la letra del recibo original) reducida al castellano.
// Se incrusta entera: recortarla al vuelo con pdf-lib pierde letras.
const DIR = join(process.cwd(), "public", "templates");
let fuentes: Promise<{ regular: Buffer; bold: Buffer; boldItalic: Buffer; logo: Buffer | null }> | null = null;
function recursos() {
  if (!fuentes) {
    fuentes = (async () => ({
      regular: await readFile(join(DIR, "fonts", "OrionRecibo-Regular.ttf")),
      bold: await readFile(join(DIR, "fonts", "OrionRecibo-Bold.ttf")),
      boldItalic: await readFile(join(DIR, "fonts", "OrionRecibo-BoldItalic.ttf")),
      logo: await readFile(join(DIR, "factura_logo.jpeg")).catch(() => null),
    }))();
    fuentes.catch(() => { fuentes = null; });
  }
  return fuentes;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as DatosRecibo & { tipo?: "EMISION" | "REGULARIZACION" };
    const f = await recursos();

    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const page = pdf.addPage([MEDIDAS_RECIBO.ancho, MEDIDAS_RECIBO.alto]); // A4
    dibujarRecibo(page, body, {
      regular: await pdf.embedFont(f.regular, { subset: false }),
      bold: await pdf.embedFont(f.bold, { subset: false }),
      boldItalic: await pdf.embedFont(f.boldItalic, { subset: false }),
      logo: f.logo ? await pdf.embedJpg(f.logo) : null,
    });
    pdf.setTitle(`Recibo de cobro de primas ${body.numeroRecibo ?? ""}`.trim());
    pdf.setAuthor("MUTUA MMT SEGUROS");

    const pdfBytes = await pdf.save();
    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="recibo_${String(body.numeroRecibo ?? "").replace(/[^A-Za-z0-9_-]/g, "")}.pdf"`,
      },
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Error desconocido" },
      { status: 500 },
    );
  }
}
