'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useAppStore } from './store';
import { useCartStore } from './cart-store';
import { esBalitaGas, precioEfectivoDe, puntosParaProductos, quedanEnPunto, type PuntoRecogida } from '@/lib/puntos-gas';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Save, Loader2, ShoppingCart, MapPin, Banknote, CheckCircle2, Copy, Wallet } from 'lucide-react';
import { useBilletera } from './billetera';
import { toast } from 'sonner';
import { AceptarReferencia } from './aceptar-referencia';
import { PasosZelle } from './pasos-zelle';
import { GuiaPagoBalita, ComoComprarBalita } from './guia-pago-balita';
import { PagarConPayPal, usePayPalActivo, type PagoPayPalOk } from './pagar-paypal';

interface PedidoData {
  nombreComprador: string;
  emailComprador: string;
  telefonoComprador: string;
  nombreDestinatario: string;
  telefonoDestinatario: string;
  carnetDestinatario: string;
  direccionDestinatario: string;
  producto: string;
  notas: string;
}

const defaultData: PedidoData = {
  nombreComprador: '',
  emailComprador: '',
  telefonoComprador: '',
  nombreDestinatario: '',
  telefonoDestinatario: '',
  carnetDestinatario: '',
  direccionDestinatario: '',
  producto: '',
  notas: '',
};

const AMBITOSMAX_ADDRESS = '6800 N Florida Ave, Tampa, FL 33604';
// Líneas a cobrar por Zelle: todo el carrito si el producto elegido está en él,
// o solo ese producto si se compró directamente.
interface LineaCarrito { id: number; nombre: string; precio: number; qty: number }
function lineasDeCompra(producto: { id?: number; nombre: string; precio: number } | null): LineaCarrito[] {
  if (!producto?.id) return [];
  const cart = useCartStore.getState().items;
  if (cart.some((i) => i.product.id === producto.id)) {
    return cart.map((i) => ({ id: i.product.id, nombre: i.product.nombre, precio: i.product.precio, qty: i.qty }));
  }
  return [{ id: producto.id, nombre: producto.nombre, precio: producto.precio, qty: 1 }];
}

export function PedidoForm() {
  const { selectedPedidoId, selectedProduct, setAdminView, adminView, mode, setCurrentView, setSelectedProduct } = useAppStore();
  const isEdit = mode === 'admin' && adminView === 'pedido-edit';
  const isPublic = mode === 'public';
  const [data, setData] = useState<PedidoData>(defaultData);
  const [errors, setErrors] = useState<Partial<Record<keyof PedidoData, string>>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lineasBase, setLineas] = useState<LineaCarrito[]>([]);
  const pagaConZelle = isPublic && !isEdit && lineasBase.length > 0;
  const [pagoZelle, setPagoZelle] = useState<PagoZelle | null>(null);
  // Las balitas de gas se recogen en uno de los dos puntos: hay que elegirlo
  const llevaGas = pagaConZelle && lineasBase.some((l) => esBalitaGas(l.nombre));
  const nBalitas = lineasBase.filter((l) => esBalitaGas(l.nombre)).reduce((s, l) => s + l.qty, 0);
  const [punto, setPunto] = useState<string | null>(null);
  const [errorPunto, setErrorPunto] = useState(false);
  const [todosPuntos, setPuntos] = useState<PuntoRecogida[]>([]);
  // Cada balita sale solo en sus puntos (con recambio: La Habana; sin recambio: Holguín)
  const idsBalitas = lineasBase.filter((l) => esBalitaGas(l.nombre)).map((l) => l.id);
  const puntos = puntosParaProductos(todosPuntos, idsBalitas);
  const balitasMezcladas = llevaGas && todosPuntos.length > 0 && puntos.length === 0;
  const lineas = lineasBase;
  const totalCarrito = Math.round(lineas.reduce((s, l) => s + Math.round(l.precio * 100) * l.qty, 0)) / 100;
  // Billetera: si el saldo alcanza, se puede pagar sin mandar un Zelle nuevo
  const { datos: billetera } = useBilletera(pagaConZelle);
  const alcanzaSaldo = !!billetera && Math.round(billetera.saldo * 100) >= Math.round(totalCarrito * 100);
  // PayPal: solo aparece si el servidor tiene las credenciales puestas
  const paypalActivo = usePayPalActivo() && pagaConZelle;
  // Los puntos los define el administrador en Tienda → Puntos de recogida
  useEffect(() => {
    if (!llevaGas) return;
    fetch('/api/tienda/puntos')
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) return;
        setPuntos(j.data);
        const ids = useCartStore.getState().items.map((i) => i.product.id);
        const deEstas = puntosParaProductos(j.data as PuntoRecogida[], ids.length ? ids : lineasBase.map((l) => l.id));
        const conBalitas = deEstas.filter((p) => (quedanEnPunto(p) ?? Infinity) > 0);
        if (conBalitas.length === 1) setPunto(conBalitas[0].id);
      })
      .catch(() => toast.error('No se pudieron cargar los puntos de recogida'));
  }, [llevaGas]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isEdit && selectedPedidoId) {
      setLoading(true);
      fetch(`/api/pedidos/${selectedPedidoId}`)
        .then(res => res.json())
        .then(json => {
          if (json.ok) {
            const p = json.data;
            setData({
              nombreComprador: p.nombreComprador || '',
              emailComprador: p.emailComprador || '',
              telefonoComprador: p.telefonoComprador || '',
              nombreDestinatario: p.nombreDestinatario || '',
              telefonoDestinatario: p.telefonoDestinatario || '',
              carnetDestinatario: p.carnetDestinatario || '',
              direccionDestinatario: p.direccionDestinatario || '',
              producto: p.producto || '',
              notas: p.notas || '',
            });
          }
        })
        .catch(() => toast.error('Error al cargar pedido'))
        .finally(() => setLoading(false));
    } else if (selectedProduct) {
      // Pre-fill form with product data from store
      const ls = isPublic ? lineasDeCompra(selectedProduct) : [];
      setLineas(ls);
      setData({
        ...defaultData,
        producto: ls.length > 1
          ? ls.map((l) => `${l.qty}x ${l.nombre}`).join(', ')
          : `${selectedProduct.nombre} - $${selectedProduct.precio.toFixed(2)}`,
        notas: `Enviar equipo a: ${AMBITOSMAX_ADDRESS}`,
      });
    }
  }, [isEdit, isPublic, selectedPedidoId, selectedProduct]);

  const validate = (): boolean => {
    const errs: Partial<Record<keyof PedidoData, string>> = {};
    if (!data.nombreComprador.trim()) errs.nombreComprador = 'Requerido';
    if (data.emailComprador && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.emailComprador)) errs.emailComprador = 'Email inválido';
    if (!data.telefonoComprador.trim()) errs.telefonoComprador = 'Requerido';
    if (!data.nombreDestinatario.trim()) errs.nombreDestinatario = 'Requerido';
    if (!data.telefonoDestinatario.trim()) errs.telefonoDestinatario = 'Requerido';
    if (!data.direccionDestinatario.trim()) errs.direccionDestinatario = 'Requerido';
    if (!data.producto.trim()) errs.producto = 'Requerido';
    if (llevaGas && !/^\d{11}$/.test(data.carnetDestinatario.replace(/\s/g, ''))) {
      errs.carnetDestinatario = 'Carnet de quien recoge: 11 dígitos';
    }
    setErrors(errs);
    const faltaPunto = llevaGas && !punto;
    setErrorPunto(faltaPunto);
    if (faltaPunto) toast.error('Elige dónde vas a recoger la balita de gas');
    return Object.keys(errs).length === 0 && !faltaPunto;
  };

  // Pago por Zelle: el servidor crea la compra y devuelve la referencia que
  // el cliente escribe en la nota del Zelle. Las balitas se confirman solas.
  const pagarConZelle = async (conSaldo = false, conPayPal = false) => {
    const res = await fetch('/api/tienda/zelle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...data,
        items: lineas.map((l) => ({ id: l.id, qty: l.qty })),
        ...(llevaGas && punto ? { puntoRecogida: punto } : {}),
        ...(conSaldo ? { pagarConSaldo: true } : {}),
      }),
    });
    const json = await res.json();
    if (!json.ok && json.requiereRegistro) {
      useAppStore.getState().pedirRegistro({ tipo: 'pedido' });
      return;
    }
    if (json.ok) {
      useCartStore.getState().clear();
      setPagoZelle({ ...json.data, metodo: conPayPal ? 'paypal' : 'zelle' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (json.faltaPunto) setErrorPunto(true);
    if (json.error && typeof json.error === 'object') {
      setErrors(Object.fromEntries(Object.entries(json.error).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
      toast.error('Revisa los datos marcados');
    } else toast.error(json.error || 'No se pudo crear la compra');
  };

  const handleSubmit = async (conSaldo = false, conPayPal = false) => {
    if (!validate()) return;
    setSaving(true);
    try {
      if (pagaConZelle) return await pagarConZelle(conSaldo, conPayPal);
      const url = isEdit ? `/api/pedidos/${selectedPedidoId}` : '/api/pedidos';
      const method = isEdit ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!json.ok && json.requiereRegistro) {
        useAppStore.getState().pedirRegistro({ tipo: 'pedido' });
        return;
      }
      if (json.ok) {
        toast.success(isEdit ? 'Pedido actualizado' : 'Pedido creado correctamente');
        setSelectedProduct(null);
        if (isPublic) {
          setCurrentView('home');
        } else {
          setAdminView('pedidos');
        }
      } else {
        if (json.error && typeof json.error === 'object') {
          setErrors(json.error);
        } else {
          toast.error(json.error || 'Error al guardar');
        }
      }
    } catch {
      toast.error('Error de conexión');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setSelectedProduct(null);
    if (isPublic) setCurrentView('home');
    else setAdminView('pedidos');
  };

  const updateField = (field: keyof PedidoData, value: string) => {
    setData(prev => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors(prev => ({ ...prev, [field]: undefined }));
  };

  if (pagoZelle) return <ResultadoZelle pago={pagoZelle} onVolver={() => { setPagoZelle(null); setSelectedProduct(null); setCurrentView('home'); }} />;

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Skeleton className="h-8 w-48 mb-6" />
        <div className="space-y-4">
          {[...Array(8)].map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8"
    >
      <div className="flex items-center gap-3 mb-6">
        <Button variant="ghost" size="icon" onClick={handleCancel}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-zinc-900">
            {isEdit ? `Editar Pedido #${selectedPedidoId}` : 'Nuevo Envío'}
          </h1>
          <p className="text-zinc-500 text-sm mt-0.5">
            {isEdit ? 'Modifica los datos del pedido' : 'Completa el formulario para crear un nuevo envío'}
          </p>
        </div>
        {selectedProduct && !isEdit && (
          <Badge className="bg-blue-100 text-blue-700 border border-blue-200 shrink-0">
            <ShoppingCart className="h-3 w-3 mr-1" />
            Comprando: {selectedProduct.nombre}
          </Badge>
        )}
      </div>

      {/* Product info banner when buying from store */}
      {selectedProduct && !isEdit && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-6"
        >
          <Card className="bg-gradient-to-r from-blue-50 to-blue-50 border border-blue-200">
            <CardContent className="p-4 flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center shrink-0 mt-0.5">
                <ShoppingCart className="h-5 w-5 text-[#123d83]" />
              </div>
              <div className="flex-1 min-w-0">
                {lineas.length > 1 ? (
                  <ul className="space-y-0.5">
                    {lineas.map((l) => (
                      <li key={l.id} className="text-sm text-[#071a46] flex justify-between gap-3">
                        <span>{l.qty}x {l.nombre}</span>
                        <span className="font-semibold">${(l.precio * l.qty).toFixed(2)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="font-semibold text-[#071a46] text-sm">{lineas[0]?.qty > 1 ? `${lineas[0].qty}x ` : ''}{selectedProduct.nombre}</p>
                )}
                <p className="text-blue-700 text-sm font-bold">
                  {lineas.length > 1 ? 'Total: ' : ''}${(lineas.length ? totalCarrito : selectedProduct.precio).toFixed(2)}
                </p>
                <div className="flex items-start gap-1.5 mt-2">
                  <MapPin className="h-3.5 w-3.5 text-blue-600 mt-0.5 shrink-0" />
                  <p className="text-xs text-[#123d83] leading-relaxed">
                    Enviar equipo a: {AMBITOSMAX_ADDRESS}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}

      <Card className="border-0 shadow-md">
        <CardContent className="p-6">
          {/* Datos del Comprador */}
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-zinc-900 mb-4 flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                <span className="text-sm font-bold text-[#123d83]">1</span>
              </div>
              Datos del Comprador
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="nombreComprador">Nombre completo *</Label>
                <Input
                  id="nombreComprador"
                  value={data.nombreComprador}
                  onChange={(e) => updateField('nombreComprador', e.target.value)}
                  placeholder="Nombre del comprador"
                  className={errors.nombreComprador ? 'border-red-500' : ''}
                />
                {errors.nombreComprador && <p className="text-xs text-red-500 mt-1">{errors.nombreComprador}</p>}
              </div>
              <div>
                <Label htmlFor="emailComprador">Email</Label>
                <Input
                  id="emailComprador"
                  type="email"
                  value={data.emailComprador}
                  onChange={(e) => updateField('emailComprador', e.target.value)}
                  placeholder="email@ejemplo.com"
                  className={errors.emailComprador ? 'border-red-500' : ''}
                />
                {errors.emailComprador && <p className="text-xs text-red-500 mt-1">{errors.emailComprador}</p>}
              </div>
              <div>
                <Label htmlFor="telefonoComprador">Teléfono *</Label>
                <Input
                  id="telefonoComprador"
                  value={data.telefonoComprador}
                  onChange={(e) => updateField('telefonoComprador', e.target.value)}
                  placeholder="786-000-0000"
                  className={errors.telefonoComprador ? 'border-red-500' : ''}
                />
                {errors.telefonoComprador && <p className="text-xs text-red-500 mt-1">{errors.telefonoComprador}</p>}
              </div>
            </div>
          </div>

          <Separator className="my-6" />

          {/* Datos del Destinatario */}
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-zinc-900 mb-4 flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                <span className="text-sm font-bold text-[#123d83]">2</span>
              </div>
              Datos del Destinatario
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="nombreDestinatario">Nombre completo *</Label>
                <Input
                  id="nombreDestinatario"
                  value={data.nombreDestinatario}
                  onChange={(e) => updateField('nombreDestinatario', e.target.value)}
                  placeholder="Nombre del destinatario"
                  className={errors.nombreDestinatario ? 'border-red-500' : ''}
                />
                {errors.nombreDestinatario && <p className="text-xs text-red-500 mt-1">{errors.nombreDestinatario}</p>}
              </div>
              <div>
                <Label htmlFor="telefonoDestinatario">Teléfono *</Label>
                <Input
                  id="telefonoDestinatario"
                  value={data.telefonoDestinatario}
                  onChange={(e) => updateField('telefonoDestinatario', e.target.value)}
                  placeholder="53-000-0000"
                  className={errors.telefonoDestinatario ? 'border-red-500' : ''}
                />
                {errors.telefonoDestinatario && <p className="text-xs text-red-500 mt-1">{errors.telefonoDestinatario}</p>}
              </div>
              <div>
                <Label htmlFor="carnetDestinatario">{llevaGas ? 'Carnet de quien recoge la balita *' : 'Carnet de identidad'}</Label>
                <Input
                  id="carnetDestinatario"
                  value={data.carnetDestinatario}
                  onChange={(e) => updateField('carnetDestinatario', e.target.value)}
                  placeholder={llevaGas ? '11 dígitos' : 'Número de carnet'}
                  inputMode={llevaGas ? 'numeric' : undefined}
                  className={errors.carnetDestinatario ? 'border-red-500' : ''}
                />
                {errors.carnetDestinatario && <p className="text-xs text-red-500 mt-1">{errors.carnetDestinatario}</p>}
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="direccionDestinatario">Dirección completa *</Label>
                <Input
                  id="direccionDestinatario"
                  value={data.direccionDestinatario}
                  onChange={(e) => updateField('direccionDestinatario', e.target.value)}
                  placeholder="Calle, municipio, provincia"
                  className={errors.direccionDestinatario ? 'border-red-500' : ''}
                />
                {errors.direccionDestinatario && <p className="text-xs text-red-500 mt-1">{errors.direccionDestinatario}</p>}
              </div>
            </div>
          </div>

          <Separator className="my-6" />

          {/* Producto */}
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-zinc-900 mb-4 flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                <span className="text-sm font-bold text-[#123d83]">3</span>
              </div>
              Detalles del Envío
            </h2>
            <div className="space-y-4">
              <div>
                <Label htmlFor="producto">Producto / Descripción del paquete *</Label>
                <Input
                  id="producto"
                  value={data.producto}
                  onChange={(e) => updateField('producto', e.target.value)}
                  placeholder="Ej: Ropa, zapatos, alimentos..."
                  className={errors.producto ? 'border-red-500' : ''}
                />
                {errors.producto && <p className="text-xs text-red-500 mt-1">{errors.producto}</p>}
              </div>
              <div>
                <Label htmlFor="notas">Notas adicionales</Label>
                <Textarea
                  id="notas"
                  value={data.notas}
                  onChange={(e) => updateField('notas', e.target.value)}
                  placeholder="Instrucciones especiales, fragilidad, etc."
                  rows={3}
                />
                {selectedProduct && !isEdit && (
                  <p className="text-xs text-[#123d83] mt-1.5 flex items-center gap-1">
                    <MapPin className="h-3 w-3" />
                    La dirección de Ambitosmax se incluye automáticamente como nota de envío
                  </p>
                )}
              </div>
            </div>
          </div>

          {llevaGas && (
            <>
              <Separator className="my-6" />
              <ComoComprarBalita />
              <div className="mb-6 mt-6">
                <h2 className="text-lg font-semibold text-zinc-900 mb-1 flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center">
                    <MapPin className="h-4 w-4 text-emerald-700" />
                  </div>
                  ¿Dónde recoges la balita de gas? *
                </h2>
                <p className="text-sm text-zinc-500 mb-1">Esta balita solo se recoge en estos puntos. Marca el punto donde quieres recogerla.</p>
                {balitasMezcladas && (
                  <p className="text-sm font-semibold text-red-600 mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2">
                    Tu carrito tiene balitas que se recogen en lugares distintos (con recambio en La Habana, sin recambio en Holguín). Cómpralas por separado: deja solo una en el carrito.
                  </p>
                )}
                <p className="text-sm font-semibold text-amber-700 mb-3">Se recoge al día siguiente del pago. Lo que se compra viernes, sábado o domingo se entrega el lunes.</p>
                <div role="radiogroup" aria-label="Punto de recogida" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {puntos.map((pt) => {
                    const { id: k, nombre, lugar } = pt;
                    const sel = punto === k;
                    const quedan = quedanEnPunto(pt);
                    const agotado = quedan !== null && quedan <= 0;
                    const pocas = quedan !== null && quedan > 0 && quedan < nBalitas;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={sel}
                        disabled={agotado}
                        onClick={() => { setPunto(k); setErrorPunto(false); }}
                        className={`text-left rounded-xl border-2 p-4 flex items-start gap-3 transition-colors ${
                          agotado ? 'border-zinc-200 bg-zinc-50 opacity-60 cursor-not-allowed'
                          : sel ? 'border-[#55b949] bg-emerald-50' : errorPunto ? 'border-red-400 bg-red-50/40' : 'border-zinc-200 hover:border-emerald-300'
                        }`}
                      >
                        <span className={`mt-0.5 h-5 w-5 rounded-full border-2 shrink-0 flex items-center justify-center ${sel ? 'border-[#55b949]' : 'border-zinc-300'}`}>
                          {sel && <span className="h-2.5 w-2.5 rounded-full bg-[#55b949]" />}
                        </span>
                        <span>
                          <span className="block font-semibold text-zinc-900">{nombre}</span>
                          {lugar && <span className="block text-sm text-zinc-600">{lugar}</span>}
                          {precioEfectivoDe(pt) !== null && (
                            <span className="block text-xs text-zinc-500 mt-0.5">En efectivo en el punto: ${precioEfectivoDe(pt)!.toFixed(2)}</span>
                          )}
                          {quedan !== null && (
                            <span className={`block text-sm font-semibold mt-1 ${agotado ? 'text-red-600' : pocas ? 'text-amber-600' : 'text-emerald-700'}`}>
                              {agotado ? 'Agotado en este punto' : `${quedan} ${quedan === 1 ? 'disponible' : 'disponibles'}${pocas ? ` (pides ${nBalitas})` : ''}`}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {errorPunto && <p className="text-xs text-red-500 mt-2">Elige uno de los puntos de recogida</p>}
              </div>
            </>
          )}

          {pagaConZelle && billetera && (
            <div className={`rounded-xl border-2 px-4 py-3 mt-4 ${alcanzaSaldo ? 'border-[#55b949] bg-emerald-50' : 'border-zinc-200 bg-zinc-50'}`}>
              <p className="flex items-center gap-2 font-semibold text-[#071a46]"><Wallet className="h-4 w-4" /> Tu saldo: ${billetera.saldo.toFixed(2)}</p>
              {alcanzaSaldo ? (
                <>
                  <p className="text-sm text-zinc-600 mt-1">Te alcanza para esta compra. Si pagas con tu saldo, la compra queda pagada al momento{llevaGas ? ' y te llega el PIN enseguida' : ''}.</p>
                  <Button
                    onClick={() => handleSubmit(true)}
                    disabled={saving}
                    className="mt-3 w-full h-auto min-h-12 py-3 whitespace-normal text-base font-bold bg-[#55b949] hover:bg-[#3f9a35] text-white"
                  >
                    {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Wallet className="h-4 w-4 mr-2" />}
                    Pagar ${totalCarrito.toFixed(2)} con mi saldo
                  </Button>
                </>
              ) : (
                <p className="text-sm text-zinc-600 mt-1">
                  No alcanza para esta compra (${totalCarrito.toFixed(2)}). Puedes pagar por Zelle abajo o{' '}
                  <button type="button" className="font-semibold text-[#123d83] underline" onClick={() => setCurrentView('billetera')}>recargar tu billetera</button>.
                </p>
              )}
            </div>
          )}
          {pagaConZelle && (
            <p className="text-sm text-zinc-600 rounded-lg bg-zinc-50 border border-zinc-200 px-3 py-2 mt-4">
              {paypalActivo
                ? 'Paga por Zelle desde la app de tu banco (te damos el correo, el monto y una referencia) o con PayPal, con tu cuenta PayPal o tarjeta.'
                : 'Al continuar te damos el correo de Zelle, el monto y una referencia. El pago lo haces desde la app de tu banco.'}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-3 pt-4">
            <Button
              onClick={() => handleSubmit()}
              disabled={saving}
              className="bg-[#123d83] hover:bg-[#071a46] text-white w-full sm:w-auto h-auto min-h-12 py-3 whitespace-normal text-base font-bold"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : pagaConZelle ? (
                <Banknote className="h-4 w-4 mr-2" />
              ) : (
                <Save className="h-4 w-4 mr-2" />
              )}
              {isEdit ? 'Actualizar Pedido' : pagaConZelle ? `Pagar $${totalCarrito.toFixed(2)} por Zelle` : 'Crear Pedido'}
            </Button>
            {paypalActivo && (
              <Button
                onClick={() => handleSubmit(false, true)}
                disabled={saving}
                data-testid="boton-pagar-paypal"
                className="bg-[#ffc439] hover:bg-[#f2b72a] text-[#003087] w-full sm:w-auto h-auto min-h-12 py-3 whitespace-normal text-base font-bold"
              >
                {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                Pagar ${totalCarrito.toFixed(2)} con PayPal
              </Button>
            )}
            <Button variant="outline" onClick={handleCancel} className="w-full sm:w-auto">
              Cancelar
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="md:hidden h-20" />
    </motion.div>
  );
}


interface PagoZelle {
  tipo: 'balitas' | 'pedido';
  /** Cómo eligió pagar el cliente (puede cambiarlo en la pantalla de pago) */
  metodo?: 'zelle' | 'paypal';
  pagadoConSaldo?: boolean;
  saldo?: number;
  pin?: string;
  correo?: 'enviado' | 'sin_email' | 'fallo';
  referencia: string;
  montoUsd: number;
  zelle: string;
  puntoRecogida?: string;
  resumen: string;
  despuesDelCierre?: boolean;
  recogida?: string;
}

function Dato({ etiqueta, valor, copiar }: { etiqueta: string; valor: string; copiar?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg bg-white border border-zinc-200 px-4 py-3">
      <div className="min-w-0">
        <p className="text-xs text-zinc-500">{etiqueta}</p>
        <p className="font-semibold text-zinc-900 [overflow-wrap:anywhere]">{valor}</p>
      </div>
      {copiar && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Copiar ${etiqueta}`}
          onClick={() => copiarTexto(valor)}
        >
          <Copy className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

const copiarTexto = (texto: string, aviso = 'Copiado') =>
  navigator.clipboard?.writeText(texto).then(() => toast.success(aviso), () => toast.error('No se pudo copiar'));

function Paso({ n, titulo, children }: { n: number; titulo: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="h-7 w-7 shrink-0 rounded-full bg-[#123d83] text-white text-sm font-bold flex items-center justify-center">{n}</span>
      <div className="min-w-0 flex-1 space-y-2 pt-0.5">
        <p className="font-semibold text-zinc-900">{titulo}</p>
        {children}
      </div>
    </li>
  );
}

function ResultadoZelle({ pago: inicial, onVolver }: { pago: PagoZelle; onVolver: () => void }) {
  const [metodo, setMetodo] = useState<'zelle' | 'paypal'>(inicial.metodo || 'zelle');
  const [pagadoPayPal, setPagadoPayPal] = useState<PagoPayPalOk | null>(null);
  const paypalActivo = usePayPalActivo();
  const pago: PagoZelle = pagadoPayPal
    ? { ...inicial, pin: pagadoPayPal.pin ?? inicial.pin, correo: pagadoPayPal.correo, puntoRecogida: pagadoPayPal.puntoRecogida || inicial.puntoRecogida, recogida: pagadoPayPal.recogida || inicial.recogida }
    : inicial;
  const balitas = pago.tipo === 'balitas';
  const irAPayPal = () => { setMetodo('paypal'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const ofrecerPayPal = paypalActivo && !pago.pagadoConSaldo ? (
    <div className="rounded-xl border-2 border-[#ffc439] bg-amber-50/60 px-4 py-3">
      <p className="font-semibold text-[#003087]">¿No tienes Zelle?</p>
      <p className="text-sm text-zinc-600">Paga la misma compra {pago.referencia} con PayPal o tarjeta. Queda pagada al momento.</p>
      <Button onClick={irAPayPal} data-testid="cambiar-a-paypal" className="mt-2 w-full h-11 font-bold bg-[#ffc439] hover:bg-[#f2b72a] text-[#003087]">Pagar con PayPal</Button>
    </div>
  ) : null;

  if (metodo === 'paypal' && !pagadoPayPal && !pago.pagadoConSaldo) {
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-6 pb-28 md:pb-8">
        <Card className="border-[#ffc439]">
          <CardContent className="p-5 sm:p-6 space-y-4">
            <div>
              <h1 className="text-xl font-bold text-zinc-900">Paga tu compra {pago.referencia} con PayPal</h1>
              <p className="text-sm text-zinc-600">{pago.resumen}</p>
            </div>
            <div className="rounded-xl bg-[#071a46] text-white px-4 py-3 flex items-center justify-between">
              <span className="text-sm">Total a pagar</span>
              <span className="text-2xl font-black text-[#7ed957]">${pago.montoUsd.toFixed(2)}</span>
            </div>
            {pago.puntoRecogida && <Dato etiqueta="Recoges en" valor={pago.puntoRecogida} />}
            <p className="text-sm text-zinc-600">
              {balitas
                ? 'Al terminar el pago en PayPal, la compra queda pagada al momento y te mostramos el PIN de recogida (también te llega por correo).'
                : 'Al terminar el pago en PayPal, el pedido queda pagado y te contactamos para coordinar la entrega.'}
            </p>
            <PagarConPayPal referencia={pago.referencia} onPagado={setPagadoPayPal} />
            <p className="text-xs text-zinc-500">El cobro aparece a nombre de Leisure Exporting LLC.</p>
            <div className="grid gap-2">
              <Button variant="outline" onClick={() => setMetodo('zelle')} data-testid="cambiar-a-zelle">Prefiero pagar por Zelle</Button>
              <Button variant="ghost" onClick={onVolver}>Volver a la tienda</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (pago.pagadoConSaldo || pagadoPayPal) {
    const conPayPal = !!pagadoPayPal;
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-8 pb-28 md:pb-8">
        <Card className="border-emerald-300">
          <CardContent className="p-6 space-y-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-9 w-9 text-[#55b949] shrink-0" />
              <div>
                <h1 className="text-xl font-bold text-zinc-900">¡Compra {pago.referencia} pagada {conPayPal ? 'con PayPal' : 'con tu saldo'}!</h1>
                <p className="text-sm text-zinc-600">{pago.resumen}</p>
              </div>
            </div>
            {balitas && pago.pin && (
              <div className="text-center">
                <p className="text-sm text-zinc-600">PIN de recogida</p>
                <p className="text-4xl font-black tracking-[0.3em] font-mono bg-[#071a46] text-[#7ed957] rounded-xl py-4 mt-1">{pago.pin}</p>
                <p className="text-xs text-zinc-500 mt-2">{pago.correo === 'enviado' ? 'También te lo enviamos por correo.' : 'Guárdalo: quien recoge debe presentar el carnet y decir este PIN.'}</p>
              </div>
            )}
            {pago.puntoRecogida && <Dato etiqueta="Recoges en" valor={pago.puntoRecogida} />}
            {balitas && pago.recogida && <Dato etiqueta="A partir de" valor={pago.recogida} />}
            {!balitas && <p className="text-sm text-zinc-600">Ya recibimos el pago. Te contactamos para coordinar la entrega.</p>}
            {typeof pago.saldo === 'number' && <Dato etiqueta="Saldo que te queda" valor={`$${pago.saldo.toFixed(2)}`} />}
            <div className="grid gap-2">
              {!conPayPal && <Button variant="outline" onClick={() => useAppStore.getState().setCurrentView('billetera')}><Wallet className="h-4 w-4 mr-2" />Ver mi billetera</Button>}
              <Button onClick={onVolver} className="bg-[#123d83] hover:bg-[#071a46] text-white">Volver a la tienda</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }
  if (balitas) {
    return (
      <div className="max-w-3xl mx-auto px-3 sm:px-6 pt-3 sm:pt-6 pb-28 md:pb-8 space-y-3">
        <GuiaPagoBalita
          referencia={pago.referencia}
          resumen={pago.resumen}
          monto={pago.montoUsd}
          zelle={pago.zelle}
          punto={pago.puntoRecogida}
          recogida={pago.recogida}
          onVerEstado={() => useAppStore.getState().setCurrentView('reserva-cilindro')}
        />
        {ofrecerPayPal}
        <Button onClick={onVolver} variant="outline" className="w-full h-11 font-bold text-[#123d83]"><ArrowLeft className="h-4 w-4 mr-1.5" />Volver a la tienda</Button>
      </div>
    );
  }
  return (
    <div className="max-w-xl mx-auto px-4 sm:px-6 py-8">
      <Card className="border-emerald-200">
        <CardContent className="p-6 space-y-5">
          {(
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-8 w-8 text-[#55b949] shrink-0" />
              <div>
                <h1 className="text-xl font-bold text-zinc-900">Tu pedido {pago.referencia} aún NO está pagado. Paga por Zelle para que sea válido</h1>
                <p className="text-sm text-zinc-600">{pago.resumen}</p>
              </div>
            </div>
          )}

          <AceptarReferencia referencia={pago.referencia}>
          <PasosZelle
            zelle={pago.zelle}
            monto={pago.montoUsd}
            referencia={pago.referencia}
            conPin={balitas}
            despues={balitas && pago.recogida ? <p className="text-sm text-zinc-600">Si pagas hoy, recoges a partir de <b>{pago.recogida}</b>.</p> : null}
          />

          {pago.puntoRecogida && <Dato etiqueta="Recoges en" valor={pago.puntoRecogida} />}

          {ofrecerPayPal}

          <div className="grid gap-2">
            {balitas && (
              <Button variant="outline" onClick={() => useAppStore.getState().setCurrentView('reserva-cilindro')}>
                Ver el estado y el PIN de mi compra
              </Button>
            )}
            <Button onClick={onVolver} className="bg-[#123d83] hover:bg-[#071a46] text-white">Volver a la tienda</Button>
          </div>
          </AceptarReferencia>
        </CardContent>
      </Card>
    </div>
  );
}
