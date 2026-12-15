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
  // Balitas (ids de producto de la tienda) que se venden en este punto.
  // Cada balita sale solo en sus puntos: con recambio en La Habana, sin recambio
  // en Holguín. null o ausente = todas las balitas (puntos antiguos).
  productos?: number[] | null;
  // Precio en efectivo en el propio punto (solo informativo; aquí se paga por Zelle)
  precioEfectivo?: number | null;
}

/** ¿Se vende esta balita (id de producto) en este punto? */
export const vendeProducto = (p: Pick<PuntoRecogida, 'productos'>, productoId: number): boolean =>
  !Array.isArray(p.productos) || p.productos.includes(productoId);

/** Puntos donde se pueden recoger TODAS estas balitas. */
export const puntosParaProductos = <T extends Pick<PuntoRecogida, 'productos'>>(puntos: T[], ids: number[]): T[] =>
  puntos.filter((p) => ids.every((id) => vendeProducto(p, id)));

/** Precio en efectivo del punto, o null si no tiene. */
export const precioEfectivoDe = (p: Pick<PuntoRecogida, 'precioEfectivo'>): number | null =>
  typeof p.precioEfectivo === 'number' && p.precioEfectivo > 0 ? p.precioEfectivo : null;

/** Balitas que quedan en el punto, o null si no se controla. */
export const quedanEnPunto = (p: Pick<PuntoRecogida, 'existencia'>): number | null =>
  typeof p.existencia === 'number' ? Math.max(0, p.existencia) : null;

export function textoPunto(p: Pick<PuntoRecogida, 'nombre' | 'lugar'>): string {
  return p.lugar ? `${p.nombre} (${p.lugar})` : p.nombre;
}

// Las balitas de gas se llaman "CILINDRO ..." en la tienda
export const esBalitaGas = (nombre: string) => /CILINDRO|BALITA|BALA DE GAS/i.test(nombre);
