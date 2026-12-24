/**
 * Lo que llevan las páginas de error además de la portada: la marca, los avisos y sus frases. Aparte
 * de `es` porque Next copia en el trozo de cada página de error todo el archivo que importe.
 */
export const shellTexts = {
  brand: "Glosa",
  notice: {
    error: "Error",
    warning: "Aviso",
  },
  error: {
    metaTitle: "Algo ha fallado · Glosa",
    title: "Algo ha fallado",
    body: "La página no se ha podido mostrar. Reintenta o vuelve al principio.",
    retry: "Reintentar",
  },
  notFound: {
    metaTitle: "Página no encontrada · Glosa",
    title: "Esta página no existe",
    body: "Comprueba la dirección o vuelve al principio.",
    home: "Volver al inicio",
  },
} as const;
