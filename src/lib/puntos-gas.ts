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
  // Balitas por producto en este punto (clave = id de producto). Se usa cuando el
  // punto vende varias balitas (p. ej. Barbosa: con recambio y sin recambio), para
  // que cada una tenga su propia cantidad. `existencia` es entonces la suma.
  existencias?: Record<string, number | null> | null;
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

/** ¿Lleva este punto cantidad propia para esta balita? */
export const tieneCantidadPropia = (p: Pick<PuntoRecogida, 'existencias'>, productoId: number): boolean =>
  !!p.existencias && Object.prototype.hasOwnProperty.call(p.existencias, String(productoId));

/** Balitas de UN producto en el punto: su cantidad propia si la tiene; si no, la del punto. */
export function quedanDeProducto(p: Pick<PuntoRecogida, 'existencia' | 'existencias'>, productoId: number): number | null {
  const n = tieneCantidadPropia(p, productoId) ? p.existencias![String(productoId)] : p.existencia;
  return typeof n === 'number' ? Math.max(0, n) : null;
}

/**
 * Balitas que quedan en el punto, o null si no se controla.
 * Con `productos`, solo las de esas balitas (suma si son varias).
 */
export function quedanEnPunto(p: Pick<PuntoRecogida, 'existencia' | 'existencias'>, productos?: number[]): number | null {
  const ids = [...new Set(productos || [])];
  if (ids.length && ids.some((id) => tieneCantidadPropia(p, id))) {
    let total = 0;
    for (const id of ids) {
      const n = quedanDeProducto(p, id);
      if (n === null) return null;
      total += n;
    }
    return total;
  }
  return typeof p.existencia === 'number' ? Math.max(0, p.existencia) : null;
}

/** Puntos que venden varias balitas: cada una lleva su propia cantidad. */
export const llevaCantidadPorBalita = (p: Pick<PuntoRecogida, 'productos'>): boolean =>
  Array.isArray(p.productos) && p.productos.length > 1;

/**
 * Deja coherente la cantidad de un punto: si vende varias balitas, cada una tiene
 * su cantidad (las que falten empiezan con `inicial`) y `existencia` es la suma
 * (null si alguna no lleva control). Si vende una sola, no hay cantidades por balita.
 */
export function normalizarCantidades<T extends PuntoRecogida>(p: T, inicial: number | null = 0): T {
  if (!llevaCantidadPorBalita(p)) {
    const { existencias: _x, ...resto } = p;
    return resto as T;
  }
  const existencias: Record<string, number | null> = {};
  for (const id of p.productos as number[]) {
    const v = tieneCantidadPropia(p, id) ? p.existencias![String(id)] : inicial;
    existencias[String(id)] = typeof v === 'number' ? Math.max(0, Math.floor(v)) : null;
  }
  const valores = Object.values(existencias);
  const existencia = valores.every((v) => typeof v === 'number') ? valores.reduce((s: number, v) => s + (v as number), 0) : null;
  return { ...p, existencias, existencia };
}

export function textoPunto(p: Pick<PuntoRecogida, 'nombre' | 'lugar'>): string {
  return p.lugar ? `${p.nombre} (${p.lugar})` : p.nombre;
}

// Las balitas de gas se llaman "CILINDRO ..." en la tienda
export const esBalitaGas = (nombre: string) => /CILINDRO|BALITA|BALA DE GAS/i.test(nombre);
