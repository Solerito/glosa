// El tope de trabajo al enlazar (R29 de la 1.4). Los datos vienen de código hostil: miles de
// `export *` cruzados o de clases que se heredan multiplican el trabajo sin que nada sea infinito.

/**
 * Un proyecto real de 5.000 archivos gasta unos pocos millones. Gastarlos todos lleva unos segundos.
 */
const MAX_STEPS = 50_000_000;

export class Steps {
  private left = MAX_STEPS;

  /** Devuelve `false` si ya no queda. Lo que esté a medias no vale: podría faltar un destino. */
  spend(count = 1): boolean {
    this.left -= count;
    return this.left >= 0;
  }

  get exhausted(): boolean {
    return this.left < 0;
  }
}
