// Tipos y utilidades de los puntos de recogida de las balitas de gas.
// La lista la edita el administrador (ver src/lib/puntos-recogida.ts).
// Sin dependencias del servidor: lo usan el formulario y la API de Stripe.
export interface PuntoRecogida {
  id: string;
  nombre: string;
  lugar: string;
  activo: boolean;
  // Balitas disponibles en este punto; null o ausente = sin control (no se limita)
  existencia?: number | null;
  // Precio de cada balita comprada en la plataforma para este punto (USD).
  // null o ausente = el precio del producto en la tienda.
  precio?: number | null;
  // Precio en efectivo en el propio punto (solo informativo; aquí se paga por Zelle)
  precioEfectivo?: number | null;
}

const precioValido = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Precio de una balita comprada para recoger en este punto. */
export const precioBalitaEnPunto = (p: Pick<PuntoRecogida, 'precio'> | null | undefined, precioProducto: number): number =>
  p && precioValido(p.precio) ? p.precio : precioProducto;

/** Precio en efectivo del punto, o null si no tiene. */
export const precioEfectivoDe = (p: Pick<PuntoRecogida, 'precioEfectivo'>): number | null =>
  precioValido(p.precioEfectivo) ? p.precioEfectivo : null;

/** Balitas que quedan en el punto, o null si no se controla. */
export const quedanEnPunto = (p: Pick<PuntoRecogida, 'existencia'>): number | null =>
  typeof p.existencia === 'number' ? Math.max(0, p.existencia) : null;

export function textoPunto(p: Pick<PuntoRecogida, 'nombre' | 'lugar'>): string {
  return p.lugar ? `${p.nombre} (${p.lugar})` : p.nombre;
}

// Las balitas de gas se llaman "CILINDRO ..." en la tienda
export const esBalitaGas = (nombre: string) => /CILINDRO|BALITA|BALA DE GAS/i.test(nombre);
