// Páginas de aterrizaje para SEO: una fuente para el sitemap y los enlaces internos.
export const SITIO = 'https://ambitosmax.com';

export const PAGINAS_SEO: { url: string; titulo: string; prioridad: number; frecuencia: 'daily' | 'weekly' | 'monthly' }[] = [
  { url: '/balitas-de-gas-en-cuba', titulo: 'Balitas de gas en Cuba', prioridad: 1.0, frecuencia: 'daily' },
  { url: '/gas-para-cuba', titulo: 'Balitas de gas para Cuba', prioridad: 0.95, frecuencia: 'daily' },
  { url: '/diesel-y-gasolina-en-cuba', titulo: 'Diésel y gasolina en Cuba', prioridad: 1.0, frecuencia: 'daily' },
  { url: '/tienda-cuba', titulo: 'Tienda online para Cuba', prioridad: 0.95, frecuencia: 'daily' },
];

/**
 * Páginas antiguas de otros servicios (envíos, paquetería, alimentos, recogida…).
 * Siguen abiertas para quien tenga el enlace, pero no van en el sitemap y
 * llevan noindex: Google solo debe mostrar balitas de gas, diésel, gasolina y triciclos.
 */
export const NO_INDEXAR = { index: false, follow: true } as const;

/** Datos estructurados de la empresa (schema.org) para Google. */
export const ORGANIZACION_JSONLD = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': `${SITIO}/#organizacion`,
  name: 'Ambitosmax',
  url: SITIO,
  logo: `${SITIO}/icon-512.png`,
  description:
    'Compras desde Estados Unidos y se entrega en Cuba: balitas de gas, diésel, gasolina y triciclos.',
  telephone: '+1-656-224-8018',
  areaServed: [{ '@type': 'Country', name: 'Cuba' }, { '@type': 'Country', name: 'United States' }],
  address: {
    '@type': 'PostalAddress',
    streetAddress: '6800 N Florida Ave',
    addressLocality: 'Tampa',
    addressRegion: 'FL',
    postalCode: '33604',
    addressCountry: 'US',
  },
  contactPoint: [
    { '@type': 'ContactPoint', telephone: '+1-656-224-8018', contactType: 'customer service', availableLanguage: ['Spanish', 'English'] },
  ],
};
