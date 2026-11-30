import { NextRequest, NextResponse } from 'next/server';
import { apiGet, apiPost, apiPut } from '@/lib/orionApi';
import { notificarCambio } from '../../../../eventos/notificador';
import { invalidateCarpetasCache } from '@/lib/carpetasCache';

export const runtime = 'nodejs';

// Versiones de una flota («Oferta 1», «Oferta 2»…): pasarela a orion-api. El usuario sale de la sesión.
//   GET  /api/flotas/carpetas/<id>/versiones                   lista + resumen de la versión en curso
//   POST /api/flotas/carpetas/<id>/versiones                   guarda la versión en curso como la siguiente oferta
//   GET  /api/flotas/carpetas/<id>/versiones/<n>               contenido completo de una oferta
//   PUT  /api/flotas/carpetas/<id>/versiones/<n>               etiqueta (estado) y nota
//   POST /api/flotas/carpetas/<id>/versiones/<n>/recuperar     la pone como versión en curso
// No hay borrado: las versiones no se eliminan.

function usuarioDe(req: NextRequest): string {
  const tok = req.cookies.get('orion_session')?.value ?? '';
  const dot = tok.lastIndexOf('.');
  if (dot < 0) return '';
  return tok.slice(0, dot).split(':')[0] ?? '';
}

type Ctx = { params: Promise<{ id: string; ruta?: string[] }> };
const destino = async (ctx: Ctx) => {
  const { id, ruta } = await ctx.params;
  return `/carpetas/${encodeURIComponent(id)}/versiones` + (ruta?.length ? '/' + ruta.map(encodeURIComponent).join('/') : '');
};
const caido = () => NextResponse.json({ error: 'El servicio no responde. Inténtalo de nuevo.' }, { status: 503 });

export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const res = await apiGet(await destino(ctx));
    return NextResponse.json(await res.json(), { status: res.status });
  } catch { return caido(); }
}

async function conCuerpo(req: NextRequest, ctx: Ctx, enviar: typeof apiPost) {
  try {
    const body = await req.json().catch(() => ({}));
    body.usuario = usuarioDe(req);
    const ruta = await destino(ctx);
    const res = await enviar(ruta, body);
    if (res.ok && ruta.endsWith('/recuperar')) { invalidateCarpetasCache(); notificarCambio(); }
    return NextResponse.json(await res.json(), { status: res.status });
  } catch { return caido(); }
}

export async function POST(req: NextRequest, ctx: Ctx) { return conCuerpo(req, ctx, apiPost); }
export async function PUT(req: NextRequest, ctx: Ctx) { return conCuerpo(req, ctx, apiPut); }
