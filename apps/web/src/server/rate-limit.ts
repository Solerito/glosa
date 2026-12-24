/**
 * Límite por IP en la memoria de la instancia. Es orientativo: cada instancia cuenta lo suyo y el
 * de verdad es el cortafuegos. La IP solo vive aquí, como clave.
 */

export interface RateLimitOptions {
  max: number;
  windowMs: number;
  maxActive: number;
  /** Tope de claves, para que no crezca sin fin. */
  maxKeys: number;
  now: () => number;
}

export type Admission = { ok: true; release: () => void } | { ok: false; retryAfter: number };

interface Entry {
  starts: number[];
  active: number;
}

export function createRateLimit({ max, windowMs, maxActive, maxKeys, now }: RateLimitOptions) {
  const entries = new Map<string, Entry>();

  let purgedAt = Number.NEGATIVE_INFINITY;

  /** Fuera las IP cuya ventana ya ha pasado y no están descargando. */
  function purge(time: number) {
    purgedAt = time;
    for (const [key, { starts, active }] of entries) {
      if (active === 0 && (starts.at(-1) ?? 0) <= time - windowMs) entries.delete(key);
    }
  }

  /** Fuera las caducadas; si no basta, la más antigua que no esté descargando. */
  function makeRoom(time: number) {
    purge(time);
    for (const [key, { active }] of entries) {
      if (entries.size < maxKeys) return;
      if (active === 0) entries.delete(key);
    }
  }

  return {
    size: () => entries.size,
    acquire(key: string): Admission {
      const time = now();
      // Como mucho una vez por ventana: ninguna IP se queda más de dos.
      if (time - purgedAt >= windowMs) purge(time);
      let entry = entries.get(key);
      if (!entry) {
        if (entries.size >= maxKeys) makeRoom(time);
        entry = { starts: [], active: 0 };
        entries.set(key, entry);
      }
      const found = entry;
      found.starts = found.starts.filter((start) => start > time - windowMs);
      // Con las dos cosas a la vez, hay que esperar la más larga.
      const busy = found.active >= maxActive ? 5 : 0;
      const spent =
        found.starts.length >= max
          ? Math.max(1, Math.ceil(((found.starts[0] as number) + windowMs - time) / 1000))
          : 0;
      if (busy || spent) return { ok: false, retryAfter: Math.max(busy, spent) };
      found.starts.push(time);
      found.active += 1;
      let released = false;
      return {
        ok: true,
        release: () => {
          if (released) return;
          released = true;
          found.active -= 1;
        },
      };
    },
  };
}

export type RateLimit = ReturnType<typeof createRateLimit>;
