const MAX_LENGTH = 60;

/**
 * Convierte un título en un identificador para URL.
 * @param {string} title
 * @returns {string}
 */
export function slugify(title) {
  return title
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_LENGTH);
}

export class SlugRegistry {
  #used = new Set();

  unique(title) {
    const base = slugify(title);
    let slug = base;
    for (let n = 2; this.#used.has(slug); n++) slug = `${base}-${n}`;
    this.#used.add(slug);
    return slug;
  }
}
