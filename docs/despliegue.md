# Despliegue en Vercel

Para desplegar o repetir el despliegue. Lo hará Claude con el conector de Vercel cuando Unai fusione el pull request de la 1.12. También vale a mano.

**A 2026-12-24 no hay nada desplegado.** Cada paso dice qué falta por comprobar.

## 1. Antes de empezar
- El pull request está fusionado y la CI de `main` en verde.
- La app de Vercel en GitHub ve `Solerito/glosa`: GitHub → Settings → Applications → Vercel → Configure → Repository access.
- El repositorio puede seguir privado. La web queda pública.

Comprobado el 2026-12-24: Vercel ya ve el repositorio y el plan es Hobby.

Sin comprobar: la CI de `main` con la 1.12, que aún no está fusionada.

## 2. Importar el proyecto
En `vercel.com/new`, antes del primer despliegue:

| Ajuste | Valor |
|---|---|
| Nombre del proyecto | `glosa` |
| Directorio raíz | `apps/web` |
| Variable de entorno | `ENABLE_EXPERIMENTAL_COREPACK=1` |

- La variable hace que Vercel use la versión de pnpm de `packageManager` (`package.json` de la raíz). Vercel la llama experimental.
- Node: `engines` pide la 24 o posterior. Usar Node 24.
- El build ejecuta `scripts/copy-grammars.mjs` y `scripts/pack-sample.mjs`, que están fuera de `apps/web`. Debe seguir activada la opción de incluir archivos de fuera del directorio raíz.
- No hace falta ninguna otra variable. La IA aún no existe.

Sin comprobar: que el build termine en Vercel, con qué pnpm y con qué Node. `packageManager` y `engines` están en el `package.json` de la raíz, no en el de `apps/web`.

## 3. Primer despliegue
El primer despliegue de un proyecto nuevo va siempre a producción. Por eso se conecta el repositorio antes y el despliegue sale de `main`.

Sin comprobar: el despliegue en sí.

## 4. Regla del cortafuegos
Una regla de límite de peticiones (`PLAN.md` 6.5):

| Campo | Valor |
|---|---|
| Rutas | las que empiezan por `/api/` |
| Límite | 40 peticiones cada 10 minutos (600 s), por IP |
| Ventana | fija |
| Al pasarse | denegar |

- Según la documentación de Vercel, Hobby permite una regla de límite por proyecto y ventanas de hasta 10 minutos.
- Se suma al límite propio de `/api/repo`, que vive en la memoria de cada instancia.

Sin comprobar: crear la regla y que corte.

## 5. Proteger `main` (opcional, de Unai)
En GitHub, en los ajustes del repositorio. Según la documentación de GitHub, con el plan gratuito solo se puede en repositorios públicos.

Sin comprobar.

## 6. Qué mirar después
Todo está sin comprobar en Vercel.

### Cabeceras y CSP
```
pnpm --filter @glosa/web check:headers <url>
```
Se lanza con el código de la versión desplegada, porque compara la CSP con la de `src/server/csp.ts`. No pide nada a GitHub. Comprueba:
- `/`, `/proyecto`, `/privacidad` y una ruta que no existe (404), dos veces cada una: estado, `nosniff`, `Referrer-Policy: no-referrer`, sin `X-Powered-By`, la CSP exacta sin `unsafe-inline` ni `unsafe-eval`, todos los scripts con el nonce, y un nonce distinto cada vez.
- Un script de `/_next/static/`: sus cabeceras y su CSP fija.
- `/api/repo`: `GET` y `OPTIONS` dan 405, y un `POST` desde otro origen, 403. Son tres peticiones que cuentan para el cortafuegos.
- Los seis `.wasm` de `/grammars`: 200, `application/wasm` y firma correcta.

Una vista previa protegida responde 401 y el comando fallará.

### A mano
- Abrir el ejemplo y un repositorio público pequeño.
- Cancelar una descarga corta la descarga en el servidor (`supportsCancellation` en `apps/web/vercel.json`).
- Un corte a mitad llega como error.
- `x-forwarded-for` no se puede falsear. Vercel documenta que lo sobrescribe.
- Ver si el panel de registros enseña la dirección pedida a GitHub, como avisa `/privacidad`.
- En las vistas previas, la CSP bloquea la barra de Vercel. Es lo esperado.

## Volver atrás
En el panel de Vercel, promover el despliegue anterior.

Sin comprobar.
