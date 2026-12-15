import { HORAS_APARTADO } from '@/lib/existencia';
import { db } from '@/lib/db';
import { itemsDeMetadata } from '@/lib/existencia';
import { normalizarCantidades, quedanDeProducto, tieneCantidadPropia, vendeProducto, type PuntoRecogida } from '@/lib/puntos-gas';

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
    const sin = balitas.filter((b) => /SIN ENTREGA DE VAC/i.test(b.nombre) && !/HABANA/i.test(b.nombre)).map((b) => b.id);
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

// 2026-12-15: balita GLP SIN entrega de vacío para La Habana, 81.16 USD por Zelle.
// Es un producto aparte (distinto precio = distinto producto) que se vende solo en
// Barbosa y Punto de Gas de Madera (Arroyo Arena), además de la balita CON recambio.
// Se crea una sola vez; la marca guarda el id del producto creado.
const MARCA_SIN_HABANA = 'alta_balita_sin_vacio_habana';
export const BALITA_SIN_HABANA = {
  nombre: 'CILINDRO GLP SIN ENTREGA DE VACÍO — LA HABANA',
  precio: 81.16,
  descripcion:
    'Precio: 81.16 USD por Zelle. No hace falta entregar cilindro vacío. Se recoge solo en Barbosa (Playa) o en el Punto de Gas de Madera (Arroyo Arena, La Lisa), La Habana. Las compras del fin de semana se recogen el lunes.',
};

/** Barbosa o Punto de Gas de Madera (Arroyo Arena): venden la balita sin recambio de La Habana. */
export const esPuntoSinHabana = (p: Pick<PuntoRecogida, 'id' | 'nombre' | 'lugar'>) =>
  !esPuntoHolguin(p) && /barbosa|madera|arroyo\s*arena/i.test(`${p.id} ${p.nombre} ${p.lugar}`);

async function idBalitaSinHabana(): Promise<number | null> {
  const fila = await db.config.findUnique({ where: { clave: MARCA_SIN_HABANA } });
  const id = Number(fila?.valor);
  return Number.isInteger(id) && id > 0 ? id : null;
}

let sinHabanaRevisado = false;
async function agregarBalitaSinHabana() {
  if (sinHabanaRevisado) return;
  if (await db.config.findUnique({ where: { clave: MARCA_SIN_HABANA } })) {
    sinHabanaRevisado = true;
    return;
  }
  // La marca se crea primero (clave única): si dos peticiones llegan a la vez, solo una crea el producto
  // Si en La Habana ya se vende a mano una balita sin recambio (un punto con varias
  // balitas), no se crea otra: se respeta lo que puso el administrador.
  const yaPuestos = await leerGuardados();
  if (yaPuestos?.some((p) => esPuntoSinHabana(p) && Array.isArray(p.productos) && p.productos.length > 1)) {
    await db.config.upsert({ where: { clave: MARCA_SIN_HABANA }, update: {}, create: { clave: MARCA_SIN_HABANA, valor: 'ya-puesta-a-mano' } });
    sinHabanaRevisado = true;
    return;
  }
  try {
    await db.config.create({ data: { clave: MARCA_SIN_HABANA, valor: 'creando' } });
  } catch {
    return;
  }
  try {
    let producto = await db.tiendaProduct.findFirst({ where: { nombre: BALITA_SIN_HABANA.nombre }, select: { id: true } });
    if (!producto) {
      // Misma foto y categoría que las otras balitas
      const modelo = await db.tiendaProduct.findFirst({
        where: { nombre: { contains: 'ENTREGA DE VAC', mode: 'insensitive' } },
        orderBy: { id: 'asc' },
        select: { imagenUrl: true, categoria: true },
      });
      producto = await db.tiendaProduct.create({
        data: {
          nombre: BALITA_SIN_HABANA.nombre,
          descripcion: BALITA_SIN_HABANA.descripcion,
          precio: BALITA_SIN_HABANA.precio,
          categoria: modelo?.categoria || 'combustible',
          orden: 0,
          activo: true,
          imagenUrl: modelo?.imagenUrl ?? null,
        },
        select: { id: true },
      });
      console.log(`[puntos] Balita sin recambio de La Habana creada: ${producto.id}`);
    }
    // Se añade a Barbosa y Arroyo Arena con su PROPIA cantidad (empieza en 0): la
    // balita que ya vendían conserva las que tenía el punto.
    const nuevoId = producto.id;
    // Base nueva (sin lista guardada): se guardan los puntos iniciales con sus balitas
    if (!(await leerGuardados())) {
      await guardarPuntos(PUNTOS_INICIALES);
      await autoasignarBalitas(PUNTOS_INICIALES);
    }
    await modificarPuntos((puntos) =>
      puntos.map((p) => {
        if (!Array.isArray(p.productos) || !esPuntoSinHabana(p) || p.productos.includes(nuevoId)) return p;
        const existencias: Record<string, number | null> = { ...(p.existencias || {}) };
        if (!p.existencias && p.productos.length === 1) existencias[String(p.productos[0])] = p.existencia ?? null;
        existencias[String(nuevoId)] = 0;
        return normalizarCantidades({ ...p, productos: [...p.productos, nuevoId], existencias });
      })
    );
    await db.config.update({ where: { clave: MARCA_SIN_HABANA }, data: { valor: String(producto.id) } });
    sinHabanaRevisado = true;
  } catch (e) {
    // Se quita la marca para reintentar en la próxima petición
    await db.config.delete({ where: { clave: MARCA_SIN_HABANA } }).catch(() => {});
    throw e;
  }
}

/**
 * Puntos que venden varias balitas pero aún tienen un solo número compartido:
 * ese número pasa a la balita CON recambio (la que ya se vendía allí) y las demás
 * empiezan en 0, para que el administrador ponga la cantidad de cada una.
 * Solo toca esos puntos; después cada balita lleva su propia cantidad.
 */
async function separarCantidades() {
  const guardados = await leerGuardados();
  if (!guardados?.some((p) => Array.isArray(p.productos) && p.productos.length > 1 && !p.existencias)) return;
  const balitas = await db.tiendaProduct.findMany({ where: { categoria: { in: ['gas', 'combustible'] } }, select: { id: true, nombre: true } });
  const conRecambio = new Set(balitas.filter((b) => /CON ENTREGA DE VAC/i.test(b.nombre)).map((b) => b.id));
  await modificarPuntos((puntos) =>
    puntos.map((p) => {
      if (!Array.isArray(p.productos) || p.productos.length < 2 || p.existencias) return p;
      const principal = p.productos.find((id) => conRecambio.has(id)) ?? p.productos[0];
      const existencias: Record<string, number | null> = {};
      for (const id of p.productos) existencias[String(id)] = id === principal ? (p.existencia ?? null) : 0;
      console.log(`[puntos] Cantidad separada por balita en ${p.id}: ${JSON.stringify(existencias)}`);
      return normalizarCantidades({ ...p, existencias });
    })
  );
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
  const habana = await idBalitaSinHabana();
  const con = balitas.filter((b) => /CON ENTREGA DE VAC/i.test(b.nombre)).map((b) => b.id);
  const sin = balitas.filter((b) => /SIN ENTREGA DE VAC/i.test(b.nombre) && b.id !== habana && !/HABANA/i.test(b.nombre)).map((b) => b.id);
  const mapa: Record<string, { productos: number[]; efectivo: number }> = {};
  // (la sin recambio de La Habana se añade aparte, con su propia cantidad)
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
    await agregarBalitaSinHabana();
    await separarCantidades();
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
 * Cambia la lista de puntos guardada bloqueando la fila mientras tanto, para que
 * dos pagos, o un pago y el panel, no se pisen.
 */
export async function modificarPuntos(cambio: (puntos: PuntoRecogida[]) => PuntoRecogida[]) {
  await db.$transaction(async (tx) => {
    const filas = await tx.$queryRawUnsafe<{ valor: string }[]>(`SELECT "valor" FROM "Config" WHERE "clave" = '${CLAVE}' FOR UPDATE`);
    if (!filas[0]) return;
    let lista: PuntoRecogida[];
    try {
      lista = JSON.parse(filas[0].valor);
    } catch {
      return;
    }
    if (!Array.isArray(lista)) return;
    await tx.$executeRawUnsafe(`UPDATE "Config" SET "valor" = $1 WHERE "clave" = '${CLAVE}'`, JSON.stringify(cambio(lista)));
  });
}

/**
 * Suma (delta > 0) o resta (delta < 0) balitas a un punto.
 * Con `productoId`, a esa balita (si el punto lleva cantidad por balita); la
 * cantidad del punto queda como la suma. Con `crear`, un punto sin control
 * empieza a contar desde 0.
 */
export async function ajustarBalitasPunto(puntoId: string, delta: number, crear = false, productoId?: number) {
  if (!puntoId || !Number.isInteger(delta) || delta === 0) return;
  await modificarPuntos((puntos) =>
    puntos.map((p) => {
      if (p.id !== puntoId) return p;
      if (productoId && tieneCantidadPropia(p, productoId)) {
        const actual = p.existencias![String(productoId)];
        if (typeof actual !== 'number' && !crear) return p;
        const existencias = { ...p.existencias!, [String(productoId)]: Math.max(0, (typeof actual === 'number' ? actual : 0) + delta) };
        return normalizarCantidades({ ...p, existencias });
      }
      if (typeof p.existencia !== 'number' && !crear) return p;
      return { ...p, existencia: Math.max(0, (typeof p.existencia === 'number' ? p.existencia : 0) + delta) };
    })
  );
}

/**
 * Descuenta balitas vendidas del punto donde se recogen (si el punto lleva control).
 * Con `items` ("id:cant,..."), de la cantidad de cada balita cuando el punto la lleva aparte.
 */
export async function descontarBalitasPunto(puntoId: string, cantidad: number, items?: string | null) {
  if (!puntoId || !(cantidad > 0)) return;
  const lineas = itemsDeMetadata(items);
  if (!lineas.length) {
    await ajustarBalitasPunto(puntoId, -cantidad);
    return;
  }
  await modificarPuntos((puntos) =>
    puntos.map((p) => {
      if (p.id !== puntoId) return p;
      let q: PuntoRecogida = p;
      let sueltas = 0;
      for (const { id, qty } of lineas) {
        const actual = tieneCantidadPropia(q, id) ? q.existencias![String(id)] : undefined;
        if (typeof actual === 'number') q = { ...q, existencias: { ...q.existencias!, [String(id)]: Math.max(0, actual - qty) } };
        else if (actual === undefined) sueltas += qty;
      }
      if (q !== p) q = normalizarCantidades(q);
      if (sueltas && !q.existencias && typeof q.existencia === 'number') q = { ...q, existencia: Math.max(0, q.existencia - sueltas) };
      return q;
    })
  );
}

/** Balitas apartadas por compras sin pagar de la última hora, por punto (total y por balita). */
async function apartadasPorPunto(): Promise<Map<string, { total: number; porProducto: Map<number, number> }>> {
  const m = new Map<string, { total: number; porProducto: Map<number, number> }>();
  try {
    const filas = await db.$queryRawUnsafe<{ puntoId: string; cantidad: number; items: string | null }[]>(
      `SELECT "puntoId", "cantidad", "items" FROM "ReservaCilindro"
       WHERE "estado" = 'pendiente_pago' AND "puntoId" IS NOT NULL
         AND "createdAt" > NOW() - INTERVAL '${HORAS_APARTADO} hours'`
    );
    for (const f of filas) {
      const a = m.get(f.puntoId) || { total: 0, porProducto: new Map<number, number>() };
      a.total += Number(f.cantidad) || 0;
      for (const { id, qty } of itemsDeMetadata(f.items)) a.porProducto.set(id, (a.porProducto.get(id) || 0) + qty);
      m.set(f.puntoId, a);
    }
  } catch {
    // la tabla aún no existe: nada apartado
  }
  return m;
}

/**
 * Balitas de un producto a la venta: la suma de lo que queda en los puntos activos
 * que venden esa balita. 0 si ningún punto activo la vende.
 * null si alguno de esos puntos no lleva control (entonces manda la existencia del producto).
 */
export async function totalBalitasEnPuntos(productoId: number, puntos?: PuntoRecogida[]): Promise<number | null> {
  const activos = (puntos || (await leerPuntosDisponibles())).filter((p) => p.activo && vendeProducto(p, productoId));
  if (!activos.length) return 0;
  let total = 0;
  for (const p of activos) {
    const n = quedanDeProducto(p, productoId);
    if (n === null) return null;
    total += n;
  }
  return total;
}

/** Puntos con las balitas a la venta: la existencia menos lo apartado en la última hora. */
export async function leerPuntosDisponibles(): Promise<PuntoRecogida[]> {
  const [puntos, apartadas] = await Promise.all([leerPuntos(), apartadasPorPunto()]);
  return puntos.map((p) => {
    const a = apartadas.get(p.id);
    if (!a) return p;
    let q = p;
    if (p.existencias) {
      const existencias: Record<string, number | null> = { ...p.existencias };
      for (const [k, v] of Object.entries(existencias)) if (typeof v === 'number') existencias[k] = Math.max(0, v - (a.porProducto.get(Number(k)) || 0));
      q = { ...q, existencias };
    }
    return typeof p.existencia === 'number' ? { ...q, existencia: Math.max(0, p.existencia - a.total) } : q;
  });
}
