# Procedencia de las skills

Copiadas y leídas enteras el 2026-12-23. Solo llevan texto: ni scripts, ni hooks, ni binarios. No se actualizan solas; para cambiar de versión hay que volver a leerlas y actualizar esta tabla.

| Skill | Origen | Commit | Licencia | La usa |
| :- | :- | :- | :- | :- |
| `frontend-design` | `anthropics/claude-plugins-official` | `44490cccaf6d` | Apache 2.0 | `implementador-web` |
| `web-design-guidelines` | `vercel-labs/agent-skills` | `18e8440f8e9e` | MIT, según su README | `implementador-web`, `guardian` |
| `test-driven-development` | `obra/superpowers` | `522986dabe61` | MIT | `implementador-motor`; `probador` lee `writing-good-tests.md` |
| `verification-before-completion` | `obra/superpowers` | `522986dabe61` | MIT | sesión principal |
| `property-based-testing` | `trailofbits/skills` | `c8b882174a4a` | CC BY-SA 4.0 | `probador` |

Cambios sobre el original:
- `property-based-testing`: quitada la línea `effort: low` de la cabecera, para que no baje el esfuerzo del subagente. No se copian su README, su icono ni su archivo para OpenAI.

Descartadas:
- `writing-guidelines` (Vercel): descarga sus reglas de internet en cada uso; pueden cambiar sin que nadie las revise.
- `systematic-debugging` (Superpowers): trae un script ejecutable.
- `webapp-testing` (Anthropic): usa Playwright en Python; aquí es en TypeScript.
- `differential-review` (Trail of Bits): obliga a escribir un informe, y el `guardian` no edita archivos.
- `subagent-driven-development` (Superpowers): hace commits desde los subagentes y elige sus modelos; choca con `CLAUDE.md`.
