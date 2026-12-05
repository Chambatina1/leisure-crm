import { HORAS_APARTADO } from '@/lib/existencia';
import { db } from '@/lib/db';
import { vendeProducto, type PuntoRecogida } from '@/lib/puntos-gas';

// Puntos de recogida de las balitas de gas, editables desde el panel
// (Tienda → Puntos de recogida). Se guardan como JSON en Config.
const CLAVE = 'puntos_recogida';

// Puntos de Holguín (pedido del 2026-12-04). Solo venden la balita SIN
// recambio (se asigna en asignarBalitasAPuntos); 90 USD en efectivo en el punto
// (informativo). Empiezan con 0 balitas: el administrador las añade en "Puntos gas".
export const PUNTOS_HOLGUIN: PuntoRecogida[] = [
  {
    id: 'banes',
    nombre: 'Punto de Gas Banes',
    lugar: 'Calle Fondo Taller Minaz entre Tráfico y Mamey, Banes, Holguín',
    activo: true,
    existencia: 0,
    precioEfectivo: 90,
  },
  {
    id: 'villa-nueva',
    nombre: 'Punto de Gas Villa Nueva',
    lugar: 'Villa Nueva, Holguín, Holguín',
    activo: false,
    existencia: 0,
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

// 2026-12-05: cada balita solo en sus puntos. Con recambio (CON ENTREGA DE VACÍO)
// en los puntos de La Habana; sin recambio (SIN ENTREGA DE VACÍO) en Holguín, y
// esa balita se vuelve a mostrar en la tienda. Una sola vez; luego lo cambia el panel.
const MARCA_PRODUCTOS = 'puntos_balitas_por_punto';
let productosRevisado = false;
async function asignarBalitasAPuntos() {
  if (productosRevisado) return;
  if (!(await db.config.findUnique({ where: { clave: MARCA_PRODUCTOS } }))) {
    const balitas = await db.tiendaProduct.findMany({ where: { categoria: { in: ['gas', 'combustible'] } }, select: { id: true, nombre: true } });
    const con = balitas.filter((b) => /CON ENTREGA DE VAC/i.test(b.nombre)).map((b) => b.id);
    const sin = balitas.filter((b) => /SIN ENTREGA DE VAC/i.test(b.nombre)).map((b) => b.id);
    const holguin = new Set(PUNTOS_HOLGUIN.map((h) => h.id));
    // jsonb por punto: Holguín → sin recambio (90 en efectivo); el resto → con recambio
    // (75 en efectivo). Se quita el precio por punto: manda el precio del producto.
    await db.$executeRawUnsafe(
      `UPDATE "Config" SET "valor" = (
         SELECT COALESCE(jsonb_agg(
           CASE WHEN e->>'id' = ANY($1::text[])
             THEN jsonb_set(jsonb_set(e - 'precio', '{productos}', $2::jsonb), '{precioEfectivo}', '90'::jsonb)
             ELSE jsonb_set(jsonb_set(e - 'precio', '{productos}', $3::jsonb), '{precioEfectivo}', '75'::jsonb)
           END ORDER BY ord), '[]'::jsonb)::text
         FROM jsonb_array_elements("valor"::jsonb) WITH ORDINALITY AS t(e, ord))
       WHERE "clave" = '${CLAVE}'`,
      [...holguin],
      JSON.stringify(sin),
      JSON.stringify(con)
    );
    // Precios confirmados por el usuario el 2026-12-05 (Zelle / efectivo en el punto)
    if (con.length) {
      await db.tiendaProduct.updateMany({
        where: { id: { in: con } },
        data: {
          precio: 70,
          descripcion:
            'Precio: 70 USD por Zelle (75 USD en efectivo en el punto). Al recoger se entrega un cilindro vacío a cambio. Se recoge solo en Bar Madera (Arroyo Arena, La Lisa) o Barbosa (Playa), La Habana. Las compras del fin de semana se recogen el lunes.',
        },
      });
    }
    if (sin.length) {
      await db.tiendaProduct.updateMany({
        where: { id: { in: sin } },
        data: {
          activo: true,
          precio: 86.99,
          descripcion:
            'Precio: 86.99 USD por la página (90 USD en efectivo en el punto). No hace falta entregar cilindro vacío. Se recoge solo en Banes o Villa Nueva, Holguín. Las compras del fin de semana se recogen el lunes.',
        },
      });
    }
    await db.config.upsert({ where: { clave: MARCA_PRODUCTOS }, update: {}, create: { clave: MARCA_PRODUCTOS, valor: new Date().toISOString() } });
  }
  productosRevisado = true;
}

// Un punto es de Holguín si su nombre, lugar o id lo dicen
export const esPuntoHolguin = (p: Pick<PuntoRecogida, 'id' | 'nombre' | 'lugar'>) =>
  /holgu[ií]n|banes|villa\s*nueva/i.test(`${p.id} ${p.nombre} ${p.lugar}`);

/**
 * Ningún punto se queda vendiendo todas las balitas: si un punto no tiene la
 * lista de balitas (creado o guardado desde un panel viejo), se le asigna por
 * región: Holguín → sin recambio (90 en efectivo); el resto → con recambio (75).
 * Solo toca los puntos sin lista, en una sola sentencia.
 */
async function autoasignarBalitas(puntos: PuntoRecogida[]): Promise<PuntoRecogida[]> {
  const sinLista = puntos.filter((p) => !Array.isArray(p.productos));
  if (!sinLista.length) return puntos;
  const balitas = await db.tiendaProduct.findMany({ where: { categoria: { in: ['gas', 'combustible'] } }, select: { id: true, nombre: true } });
  const con = balitas.filter((b) => /CON ENTREGA DE VAC/i.test(b.nombre)).map((b) => b.id);
  const sin = balitas.filter((b) => /SIN ENTREGA DE VAC/i.test(b.nombre)).map((b) => b.id);
  const mapa: Record<string, { productos: number[]; efectivo: number }> = {};
  for (const p of sinLista) mapa[p.id] = esPuntoHolguin(p) ? { productos: sin, efectivo: 90 } : { productos: con, efectivo: 75 };
  await db.$executeRawUnsafe(
    `UPDATE "Config" SET "valor" = (
       SELECT COALESCE(jsonb_agg(
         CASE WHEN jsonb_typeof(e->'productos') IS DISTINCT FROM 'array' AND $1::jsonb ? (e->>'id') THEN
           jsonb_set(
             CASE WHEN jsonb_typeof(e->'precioEfectivo') = 'number' THEN e
                  ELSE jsonb_set(e, '{precioEfectivo}', $1::jsonb->(e->>'id')->'efectivo') END,
             '{productos}', $1::jsonb->(e->>'id')->'productos')
         ELSE e END ORDER BY ord), '[]'::jsonb)::text
       FROM jsonb_array_elements("valor"::jsonb) WITH ORDINALITY AS t(e, ord))
     WHERE "clave" = '${CLAVE}'`,
    JSON.stringify(mapa)
  );
  console.log(`[puntos] Balitas asignadas a puntos sin lista: ${sinLista.map((p) => p.id).join(', ')}`);
  return (await leerGuardados()) || puntos;
}

export async function leerPuntos(): Promise<PuntoRecogida[]> {
  try {
    await agregarPuntosHolguin();
    await asignarBalitasAPuntos();
  } catch (e) {
    console.error('[puntos] No se pudieron preparar los puntos:', e instanceof Error ? e.message : e);
  }
  const guardados = await leerGuardados();
  if (!guardados) return PUNTOS_INICIALES;
  try {
    return await autoasignarBalitas(guardados);
  } catch (e) {
    console.error('[puntos] No se pudieron asignar balitas a los puntos:', e instanceof Error ? e.message : e);
    return guardados;
  }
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
 * Balitas de un producto a la venta: la suma de lo que queda en los puntos activos
 * que venden esa balita. 0 si ningún punto activo la vende.
 * null si alguno de esos puntos no lleva control (entonces manda la existencia del producto).
 */
export async function totalBalitasEnPuntos(productoId: number, puntos?: PuntoRecogida[]): Promise<number | null> {
  const activos = (puntos || (await leerPuntosDisponibles())).filter((p) => p.activo && vendeProducto(p, productoId));
  if (!activos.length) return 0;
  if (activos.some((p) => typeof p.existencia !== 'number')) return null;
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
