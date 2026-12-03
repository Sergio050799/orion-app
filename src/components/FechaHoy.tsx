'use client';

import { useEffect, useState } from 'react';

/** Fecha de hoy según el reloj del navegador. Es `null` en el servidor y en el primer pintado:
 *  las páginas se compilan un día y se abren otro, y pintar la fecha directamente hace que el
 *  texto del servidor y el del navegador no coincidan (aviso de hidratación de React). */
export function useHoy(): Date | null {
  const [hoy, setHoy] = useState<Date | null>(null);
  useEffect(() => { setHoy(new Date()); }, []);
  return hoy;
}

/** Texto con la fecha de hoy: «jueves, 3 de diciembre de 2026» (larga) o «3 dic 2026» (corta). */
export function FechaHoy({ formato = 'larga', mayuscula = false }: { formato?: 'larga' | 'corta'; mayuscula?: boolean }) {
  const hoy = useHoy();
  if (!hoy) return <>{' '}</>;
  const txt = new Intl.DateTimeFormat('es-ES', { dateStyle: formato === 'larga' ? 'full' : 'medium' }).format(hoy);
  return <>{mayuscula ? txt.charAt(0).toUpperCase() + txt.slice(1) : txt}</>;
}
