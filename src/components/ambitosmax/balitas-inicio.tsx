'use client';

import { useEffect, useState } from 'react';
import { MapPin, ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { useCartStore } from './cart-store';
import { esBalitaGas, precioEfectivoDe, quedanEnPunto, vendeProducto, type PuntoRecogida } from '@/lib/puntos-gas';

interface Producto {
  id: number;
  nombre: string;
  precio: number;
  categoria: string;
  imagenUrl: string | null;
  existencia?: number | null;
}

// Nombre corto para el cliente: lo que importa es si entrega o no el vacío
const titulo = (nombre: string) =>
  /SIN ENTREGA/i.test(nombre) ? 'Balita de gas sin recambio' : /CON ENTREGA/i.test(nombre) ? 'Balita de gas con recambio' : nombre;
const detalle = (nombre: string) =>
  /SIN ENTREGA/i.test(nombre) ? 'No hace falta entregar balita vacía' : /CON ENTREGA/i.test(nombre) ? 'Al recoger entregas tu balita vacía' : '';

/** Las balitas de gas de la tienda en el inicio, cada una con su precio y solo sus puntos. */
export function BalitasInicio() {
  const [balitas, setBalitas] = useState<Producto[]>([]);
  const [puntos, setPuntos] = useState<PuntoRecogida[]>([]);
  const [imgError, setImgError] = useState<Set<number>>(new Set());
  const addItem = useCartStore((s) => s.add);
  const setCartOpen = useCartStore((s) => s.setOpen);

  useEffect(() => {
    fetch('/api/tienda')
      .then((r) => r.json())
      .then((j) => {
        if (j.ok && Array.isArray(j.data?.products)) {
          // Con recambio primero (La Habana), luego sin recambio (Holguín)
          const lista = (j.data.products as Producto[])
            .filter((p) => esBalitaGas(p.nombre))
            .sort((a, b) => Number(/SIN ENTREGA/i.test(a.nombre)) - Number(/SIN ENTREGA/i.test(b.nombre)));
          setBalitas(lista);
        }
      })
      .catch(() => {});
    fetch('/api/tienda/puntos')
      .then((r) => r.json())
      .then((j) => { if (j.ok) setPuntos(j.data); })
      .catch(() => {});
  }, []);

  // Solo las balitas que tienen puntos asignados (las dos de hoy: con y sin recambio)
  const conPuntos = balitas.filter((p) => puntos.some((pt) => Array.isArray(pt.productos) && pt.productos.includes(p.id)));
  const mostrar = conPuntos.length ? conPuntos : balitas;
  if (!mostrar.length || !puntos.length) return null;

  function comprar(p: Producto) {
    const enCarrito = useCartStore.getState().items;
    // Las dos balitas se recogen en lugares distintos: no se mezclan en una compra
    const otra = enCarrito.find((i) => esBalitaGas(i.product.nombre) && i.product.id !== p.id);
    if (otra) {
      toast.error('Ya tienes la otra balita en el carrito. Se recogen en lugares distintos: cómprala primero o quítala del carrito.');
      setCartOpen(true);
      return;
    }
    const qty = enCarrito.find((i) => i.product.id === p.id)?.qty || 0;
    if (p.existencia != null && qty >= p.existencia) {
      toast.error(p.existencia > 0 ? `Solo quedan ${p.existencia}` : 'Agotada por ahora');
      if (qty > 0) setCartOpen(true);
      return;
    }
    addItem({ id: p.id, nombre: p.nombre, precio: p.precio, categoria: p.categoria, imagenUrl: p.imagenUrl });
    setCartOpen(true);
  }

  return (
    <section className="bg-white py-8 border-b border-zinc-100">
      <div className="max-w-5xl mx-auto px-4">
        <h2 className="text-xl md:text-2xl font-black text-[#071a46] text-center mb-1">Balitas de gas en Cuba</h2>
        <p className="text-sm text-zinc-500 text-center mb-6">Pagas por Zelle desde Estados Unidos y se recoge en el punto que elijas.</p>
        <div className={`grid gap-4 ${mostrar.length > 1 ? 'md:grid-cols-2' : 'max-w-md mx-auto'}`}>
          {mostrar.map((p) => {
            const suyos = puntos.filter((pt) => vendeProducto(pt, p.id));
            const efectivo = suyos.map(precioEfectivoDe).find((x) => x !== null) ?? null;
            const agotada = p.existencia != null && p.existencia <= 0;
            return (
              <article key={p.id} className="rounded-2xl border-2 border-emerald-100 bg-gradient-to-b from-emerald-50/60 to-white p-4 flex gap-4">
                <div className="w-24 sm:w-28 shrink-0 flex items-center justify-center">
                  <img
                    src={p.imagenUrl && !imgError.has(p.id) ? p.imagenUrl : '/carrusel/bala-gas.png'}
                    alt={titulo(p.nombre)}
                    onError={() => setImgError((s) => new Set(s).add(p.id))}
                    className="max-h-32 w-full object-contain drop-shadow"
                  />
                </div>
                <div className="flex-1 min-w-0 flex flex-col">
                  <h3 className="font-black text-[#071a46] leading-tight">{titulo(p.nombre)}</h3>
                  {detalle(p.nombre) && <p className="text-xs text-zinc-500 mt-0.5">{detalle(p.nombre)}</p>}
                  <p className="mt-2">
                    <span className="text-2xl font-black text-[#123d83]">${p.precio.toFixed(2)}</span>
                    <span className="text-xs text-zinc-500"> por Zelle</span>
                  </p>
                  {efectivo !== null && <p className="text-xs text-zinc-500">${efectivo.toFixed(2)} en efectivo en el punto</p>}
                  {suyos.length > 0 && (
                    <ul className="mt-2 space-y-0.5">
                      {suyos.map((pt) => {
                        const q = quedanEnPunto(pt);
                        return (
                          <li key={pt.id} className="flex items-start gap-1.5 text-xs text-zinc-700">
                            <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-px" />
                            <span className="flex-1 min-w-0">{pt.nombre}</span>
                            {q !== null && (
                              <span className={`shrink-0 font-semibold ${q === 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                                {q === 0 ? 'Agotado' : `${q} disp.`}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <button
                    onClick={() => comprar(p)}
                    disabled={agotada}
                    className={`mt-3 w-full rounded-xl py-2.5 text-sm font-bold flex items-center justify-center gap-1.5 ${
                      agotada ? 'bg-zinc-200 text-zinc-500 cursor-not-allowed' : 'bg-[#55b949] hover:bg-[#3f9a35] text-white'
                    }`}
                  >
                    {agotada ? 'Agotada por ahora' : (<><ShoppingCart className="h-4 w-4" />Comprar</>)}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
