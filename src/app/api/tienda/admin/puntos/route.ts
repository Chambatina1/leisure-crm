import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireTienda } from '@/lib/admin-auth';
import { db } from '@/lib/db';
import { ajustarBalitasPunto, guardarPuntos, leerPuntos } from '@/lib/puntos-recogida';
import { normalizarCantidades, type PuntoRecogida } from '@/lib/puntos-gas';

const puntosSchema = z
  .array(
    z.object({
      id: z.string().max(60).optional().or(z.literal('')),
      nombre: z.string().trim().min(2, 'Cada punto necesita un nombre').max(80),
      lugar: z.string().trim().max(120).optional().default(''),
      activo: z.boolean().optional().default(true),
      existencia: z.number().int().min(0).max(100000).nullable().optional().default(null),
      // undefined = el panel no la mandó (versión vieja): se conserva la que había
      productos: z.array(z.number().int().positive()).max(50).nullable().optional(),
      precioEfectivo: z.number().positive().max(10000).nullable().optional(),
      // Cantidad por balita (puntos que venden varias). undefined = se conserva la que había
      existencias: z.record(z.string().regex(/^\d+$/), z.number().int().min(0).max(100000).nullable()).nullable().optional(),
    })
  )
  .max(30);

const slug = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'punto';

// GET /api/tienda/admin/puntos — todos los puntos de recogida
export async function GET(request: NextRequest) {
  const denied = requireTienda(request);
  if (denied) return denied;
  return NextResponse.json({ ok: true, data: await leerPuntos() });
}

// PUT /api/tienda/admin/puntos — guarda la lista completa
export async function PUT(request: NextRequest) {
  const denied = requireTienda(request);
  if (denied) return denied;
  try {
    const validated = puntosSchema.safeParse(await request.json());
    if (!validated.success) {
      const msg = validated.error.issues[0]?.message || 'Datos no válidos';
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    }
    // Los puntos ya existentes conservan su id; los nuevos lo sacan del nombre
    const antes = new Map((await leerPuntos()).map((p) => [p.id, p]));
    const usados = new Set<string>();
    const puntos = validated.data.map((p) => {
      let id = p.id || slug(p.nombre);
      for (let n = 2; usados.has(id); n++) id = `${slug(p.nombre)}-${n}`;
      usados.add(id);
      const dinero = (n: number | null | undefined) => (typeof n === 'number' ? Math.round(n * 100) / 100 : null);
      const previo = antes.get(id);
      const productos = Array.isArray(p.productos) ? [...new Set(p.productos)] : (previo?.productos ?? null);
      let existencias = p.existencias === undefined ? (previo?.existencias ?? null) : p.existencias;
      // Un punto que vendía una sola balita y pasa a vender varias: la que ya tenía
      // conserva la cantidad del punto; las nuevas empiezan en 0.
      if (!existencias && Array.isArray(previo?.productos) && previo.productos.length === 1) {
        existencias = { [String(previo.productos[0])]: p.existencia ?? null };
      }
      const punto: PuntoRecogida = {
        id, nombre: p.nombre, lugar: p.lugar || '', activo: p.activo, existencia: p.existencia ?? null,
        productos,
        precioEfectivo: p.precioEfectivo === undefined ? (previo?.precioEfectivo ?? null) : dinero(p.precioEfectivo),
        ...(existencias ? { existencias } : {}),
      };
      return normalizarCantidades(punto);
    });
    await guardarPuntos(puntos);
    return NextResponse.json({ ok: true, data: puntos });
  } catch (error) {
    console.error('Error guardando puntos de recogida:', error);
    return NextResponse.json({ ok: false, error: 'Error al guardar puntos' }, { status: 500 });
  }
}

const sumarSchema = z.object({
  id: z.string().min(1).max(60),
  sumar: z.number().int().min(-10000).max(10000),
  // En puntos que venden varias balitas: a cuál se le suman
  productoId: z.number().int().positive().optional(),
});

// PATCH /api/tienda/admin/puntos — { id, sumar, productoId? }: añade (o quita) balitas a un punto
export async function PATCH(request: NextRequest) {
  const denied = requireTienda(request);
  if (denied) return denied;
  try {
    const v = sumarSchema.safeParse(await request.json());
    if (!v.success || v.data.sumar === 0) return NextResponse.json({ ok: false, error: 'Cantidad no válida' }, { status: 400 });
    const puntos = await leerPuntos();
    if (!puntos.some((p) => p.id === v.data.id)) return NextResponse.json({ ok: false, error: 'Guarda el punto primero' }, { status: 404 });
    // Si la lista aún no está guardada en la base, se guarda antes de sumar
    if (!(await db.config.findUnique({ where: { clave: 'puntos_recogida' } }))) await guardarPuntos(puntos);
    await ajustarBalitasPunto(v.data.id, v.data.sumar, true, v.data.productoId);
    return NextResponse.json({ ok: true, data: await leerPuntos() });
  } catch (error) {
    console.error('Error sumando balitas al punto:', error);
    return NextResponse.json({ ok: false, error: 'Error al sumar balitas' }, { status: 500 });
  }
}
