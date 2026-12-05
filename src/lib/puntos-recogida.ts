import { HORAS_APARTADO } from '@/lib/existencia';
import { db } from '@/lib/db';
import type { PuntoRecogida } from '@/lib/puntos-gas';

// Puntos de recogida de las balitas de gas, editables desde el panel
// (Tienda → Puntos de recogida). Se guardan como JSON en Config.
const CLAVE = 'puntos_recogida';

// Puntos de Holguín (pedido del 2026-12-04). Precio propio: 86.99 USD en la
// plataforma; 90 USD en efectivo en el punto (informativo). Empiezan con 0
// balitas: el administrador las añade en el panel "Puntos gas".
export const PUNTOS_HOLGUIN: PuntoRecogida[] = [
  {
    id: 'banes',
    nombre: 'Punto de Gas Banes',
    lugar: 'Calle Fondo Taller Minaz entre Tráfico y Mamey, Banes, Holguín',
    activo: true,
    existencia: 0,
    precio: 86.99,
    precioEfectivo: 90,
  },
  {
    id: 'villa-nueva',
    nombre: 'Punto de Gas Villa Nueva',
    lugar: 'Villa Nueva, Holguín, Holguín',
    activo: false,
    existencia: 0,
    precio: 86.99,
    precioEfectivo: 90,
  },
];
// Marca para añadir los puntos de Holguín una sola vez a la lista ya guardada
// (si luego el administrador los borra, no vuelven a aparecer).
const MARCA_HOLGUIN = 'puntos_holguin_agregados';

export const PUNTOS_INICIALES: PuntoRecogida[] = [
  { id: 'bar-madera', nombre: 'Punto de Gas de Madera', lugar: 'Arroyo Arena, La Lisa', activo: true },
  { id: 'barbosa', nombre: 'Punto de venta Barbosa', lugar: 'Municipio Playa', activo: true },
  ...PUNTOS_HOLGUIN,
];

async function leerGuardados(): Promise<PuntoRecogida[] | null> {
  const fila = await db.config.findUnique({ where: { clave: CLAVE } });
  if (!fila?.valor) return null;
  try {
    const lista = JSON.parse(fila.valor);
    return Array.isArray(lista) ? lista : null;
  } catch {
    return null;
  }
}

let holguinRevisado = false;
/** Añade una vez los puntos de Holguín a la lista guardada que aún no los tenga. */
async function agregarPuntosHolguin() {
  if (holguinRevisado) return;
  const hecho = await db.config.findUnique({ where: { clave: MARCA_HOLGUIN } });
  if (!hecho) {
    const guardados = await leerGuardados();
    if (guardados) {
      // Se añaden al final en una sola sentencia que solo agrega los que no estén
      // (sin pisar cambios de existencia simultáneos ni duplicar si dos peticiones llegan a la vez)
      if (PUNTOS_HOLGUIN.some((h) => !guardados.some((p) => p.id === h.id))) {
        await db.$executeRawUnsafe(
          `UPDATE "Config" SET "valor" = ("valor"::jsonb || (
             SELECT COALESCE(jsonb_agg(n ORDER BY ord), '[]'::jsonb)
             FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(n, ord)
             WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements("Config"."valor"::jsonb) e WHERE e->>'id' = n->>'id')
           ))::text
           WHERE "clave" = '${CLAVE}'`,
          JSON.stringify(PUNTOS_HOLGUIN)
        );
      }
    }
    await db.config.upsert({ where: { clave: MARCA_HOLGUIN }, update: {}, create: { clave: MARCA_HOLGUIN, valor: new Date().toISOString() } });
  }
  holguinRevisado = true;
}

export async function leerPuntos(): Promise<PuntoRecogida[]> {
  try {
    await agregarPuntosHolguin();
  } catch (e) {
    console.error('[puntos] No se pudieron añadir los puntos de Holguín:', e instanceof Error ? e.message : e);
  }
  return (await leerGuardados()) || PUNTOS_INICIALES;
}

export async function guardarPuntos(puntos: PuntoRecogida[]) {
  const valor = JSON.stringify(puntos);
  await db.config.upsert({ where: { clave: CLAVE }, update: { valor }, create: { clave: CLAVE, valor } });
}

/**
 * Suma (delta > 0) o resta (delta < 0) balitas a un punto, en una sola
 * sentencia para que dos pagos o un pago y el panel no se pisen.
 * Con `crear`, un punto sin control empieza a contar desde 0.
 */
export async function ajustarBalitasPunto(puntoId: string, delta: number, crear = false) {
  if (!puntoId || !Number.isInteger(delta) || delta === 0) return;
  await db.$executeRawUnsafe(
    `UPDATE "Config" SET "valor" = (
       SELECT COALESCE(jsonb_agg(
         CASE WHEN e->>'id' = $1::text AND ($3::boolean OR jsonb_typeof(e->'existencia') = 'number')
           THEN jsonb_set(e, '{existencia}', to_jsonb(GREATEST(COALESCE(
             CASE WHEN jsonb_typeof(e->'existencia') = 'number' THEN (e->>'existencia')::numeric::int END, 0) + $2::int, 0)))
           ELSE e END ORDER BY ord), '[]'::jsonb)::text
       FROM jsonb_array_elements("valor"::jsonb) WITH ORDINALITY AS t(e, ord))
     WHERE "clave" = '${CLAVE}'`,
    puntoId,
    delta,
    crear
  );
}

/** Descuenta balitas vendidas del punto donde se recogen (si el punto lleva control). */
export async function descontarBalitasPunto(puntoId: string, cantidad: number) {
  if (!puntoId || !(cantidad > 0)) return;
  await ajustarBalitasPunto(puntoId, -cantidad);
}

/** Balitas apartadas por compras sin pagar de la última hora, por punto. */
async function apartadasPorPunto(): Promise<Map<string, number>> {
  try {
    const filas = await db.$queryRawUnsafe<{ puntoId: string; n: number }[]>(
      `SELECT "puntoId", SUM("cantidad")::int AS n FROM "ReservaCilindro"
       WHERE "estado" = 'pendiente_pago' AND "puntoId" IS NOT NULL
         AND "createdAt" > NOW() - INTERVAL '${HORAS_APARTADO} hours'
       GROUP BY "puntoId"`
    );
    return new Map(filas.map((f) => [f.puntoId, Number(f.n) || 0]));
  } catch {
    return new Map(); // la tabla aún no existe: nada apartado
  }
}

/**
 * Balitas a la venta en la tienda: la suma de lo que queda en los puntos activos.
 * null si algún punto activo no lleva control (entonces manda la existencia del producto).
 */
export async function totalBalitasEnPuntos(): Promise<number | null> {
  const activos = (await leerPuntosDisponibles()).filter((p) => p.activo);
  if (!activos.length || activos.some((p) => typeof p.existencia !== 'number')) return null;
  return activos.reduce((s, p) => s + (p.existencia as number), 0);
}

/** Puntos con las balitas a la venta: la existencia menos lo apartado en la última hora. */
export async function leerPuntosDisponibles(): Promise<PuntoRecogida[]> {
  const [puntos, apartadas] = await Promise.all([leerPuntos(), apartadasPorPunto()]);
  return puntos.map((p) =>
    typeof p.existencia === 'number'
      ? { ...p, existencia: Math.max(0, p.existencia - (apartadas.get(p.id) || 0)) }
      : p
  );
}
