import type { Metadata } from 'next';
import { SeoPage } from '@/components/ambitosmax/seo-page';
import { NO_INDEXAR } from '@/lib/seo-paginas';

export const metadata: Metadata = {
  robots: NO_INDEXAR,
  title: "Paquetería a Cuba — Servicio de Paquetes desde EE.UU.",
  description: "Envía paquetes de cualquier tamaño a Cuba con tarifas competitivas",
  alternates: { canonical: '/paqueteria-a-cuba' },
  openGraph: { url: '/paqueteria-a-cuba', images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'Ambitosmax' }], title: "Paquetería a Cuba — Servicio de Paquetes desde EE.UU.", description: "Envía paquetes de cualquier tamaño a Cuba con tarifas competitivas", type: 'website', siteName: 'Ambitosmax', locale: 'es_US' },
};

export default function Page() {
  return (
    <SeoPage
      ruta="/paqueteria-a-cuba"
      titulo="Paquetería a Cuba — Servicio de Paquetes desde EE.UU."
      subtitulo="Envía paquetes de cualquier tamaño a Cuba con tarifas competitivas"
      descripcion="Nuestro servicio de paquetería a Cuba maneja paquetes de todos los tamaños: desde sobras y cajas pequeñas hasta envíos comerciales. Con tarifas por libra competitivas y garantía de entrega en toda la isla."
      beneficios={['Tarifas por libra competitivas', 'Sin límite de peso', 'Empaque incluido', 'Seguro de envío disponible', 'Aduana manejada por nosotros', 'Entrega en toda Cuba']}
      faqs={[{q: '¿Cuál es la tarifa por libra?', a: 'Nuestras tarifas empiezan desde $4.50 por libra según el destino y tipo de servicio.'}, {q: '¿Hay restricciones?', a: 'Algunos artículos tienen restricciones aduanales. Contáctanos para verificar tu envío.'}]}
    />
  );
}
