# Despliegue en Vercel

Para repetir el despliegue o cambiarlo.

**Desplegado el 2026-12-24 en <https://glosa-liard.vercel.app>.** Cada fusión en `main` publica sola, sin esperar a la CI de `main`: se fusiona solo con la CI del pull request en verde.

## 1. Antes de empezar
- El pull request está fusionado y la CI de `main` en verde.
- La app de Vercel en GitHub ve `Solerito/glosa`: GitHub → Settings → Applications → Vercel → Configure → Repository access.
- El repositorio puede seguir privado. La web queda pública.

Comprobado el 2026-12-24: Vercel ve el repositorio y el plan es Hobby.

## 2. Importar el proyecto
En `vercel.com/new`, antes del primer despliegue:

| Ajuste | Valor |
|---|---|
| Nombre del proyecto | `glosa` |
| Directorio raíz | `apps/web` |
| Variable de entorno | `ENABLE_EXPERIMENTAL_COREPACK=1` |

- La variable hace que Vercel use la versión de pnpm de `packageManager` (`package.json` de la raíz). Vercel la llama experimental.
- Node: `engines` pide la 24 o posterior. Usar Node 24: a un proyecto nuevo, Vercel le pone la 26.
- El build ejecuta `scripts/copy-grammars.mjs` y `scripts/pack-sample.mjs`, que están fuera de `apps/web`. Debe seguir activada la opción de incluir archivos de fuera del directorio raíz.
- No hace falta ninguna otra variable. La IA aún no existe.

Comprobado el 2026-12-24: el build termina en unos 20 segundos, con pnpm 12.30.1 y Node 24.

## 3. Primer despliegue
El primer despliegue de un proyecto nuevo va siempre a producción. Por eso se conecta el repositorio antes y el despliegue sale de `main`.

Comprobado el 2026-12-24: al fusionar en `main`, Vercel publicó solo. La dirección pública es la de arriba; las de cada despliegue piden cuenta de Vercel.

## 4. Regla del cortafuegos
Una regla de límite de peticiones (`PLAN.md` 6.5):

| Campo | Valor |
|---|---|
| Rutas | las que empiezan por `/api/` |
| Límite | 40 peticiones cada 10 minutos (600 s), por IP |
| Ventana | fija |
| Al pasarse | `Too Many Requests (429)`; con `Deny (403)`, Glosa diría que ha fallado GitHub |

- Según la documentación de Vercel, Hobby permite una regla de límite por proyecto y ventanas de hasta 10 minutos.
- Se suma al límite propio de `/api/repo`, que vive en la memoria de cada instancia.

Se crea en el panel, en el Firewall del proyecto, y hay que publicarla: el conector de Vercel puede leerla, pero no escribirla (403).

Comprobado el 2026-12-24: creada por Unai; pasan 40 peticiones y la 41 da 429.

## 5. Proteger `main` (opcional, de Unai)
En GitHub, en los ajustes del repositorio. Según la documentación de GitHub, con el plan gratuito solo se puede en repositorios públicos.

Sin comprobar.

## 6. Qué mirar después
Lo comprobado es del 2026-12-24, en producción.

### Cabeceras y CSP
```
pnpm --filter @glosa/web check:headers <url>
```
Se lanza con el código de la versión desplegada, porque compara la CSP con la de `src/server/csp.ts`. No pide nada a GitHub. Comprueba:
- `/`, `/proyecto`, `/privacidad` y una ruta que no existe (404), dos veces cada una: estado, `nosniff`, `Referrer-Policy: no-referrer`, sin `X-Powered-By`, la CSP exacta sin `unsafe-inline` ni `unsafe-eval`, todos los scripts con el nonce, y un nonce distinto cada vez.
- Un script de `/_next/static/`: sus cabeceras y su CSP fija.
- `/api/repo`: `GET` y `OPTIONS` dan 405, y un `POST` desde otro origen, 403. Son tres peticiones que cuentan para el cortafuegos.
- Los seis `.wasm` de `/grammars`: 200, `application/wasm` y firma correcta.

Resultado: 114 comprobaciones, todas bien.

Una vista previa protegida pide cuenta de Vercel y el comando fallará.

### A mano
- Abrir el ejemplo y un repositorio público pequeño. Bien: el ejemplo, en Chromium y WebKit hasta exportar, sin errores de CSP ni otros dominios; `is-odd`, en Brave hasta la revisión.
- Cancelar una descarga corta la descarga en el servidor (`supportsCancellation` en `apps/web/vercel.json`). Bien: registra `code=cancelled`.
- Un corte a mitad llega como error. **No:** el servidor corta, pero Vercel cierra la respuesta como si estuviera completa. La web lo detecta mirando si el zip trae su registro final.
- `x-forwarded-for` no se puede falsear. Bien: con cinco IP inventadas, corta igual al pasar de 10.
- Los registros que da el conector no llevan el nombre del repositorio. Sin comprobar: si el panel enseña la dirección pedida a GitHub, como avisa `/privacidad`.
- En las vistas previas, la CSP bloquea la barra de Vercel. Es lo esperado.

## Volver atrás
En el panel de Vercel, promover el despliegue anterior.

Sin comprobar.
