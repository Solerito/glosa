# Origen de las fuentes

Las dos llevan la licencia SIL Open Font License 1.1, sin nombre reservado, así que se pueden recortar conservando el nombre.

| Archivo | Repositorio y commit | Archivo de origen | SHA-256 del origen | Licencia |
|---|---|---|---|---|
| `Literata-latin.woff2` | `googlefonts/literata`, `0c2761b727a1b3a7cffd313c37f0f5163dfc7a63` | `fonts/variable/Literata[opsz,wght].ttf` | `b41138c9373112f32abb589cc22e8674b06ed4048b0c513be922bdd26f274440` | `Literata-OFL.txt` |
| `CommitMono-latin.woff2` | `eigilnikolajsen/commit-mono`, `d407cd2bf8e01ca1db70544052fbbb9606406c3b` | `src/fonts/fontlab/CommitMonoV143-VF.ttf` | `98de9a901163a769812c3cf2f1b86d63a98a9ced6720d747aa6652688407c34f` | `CommitMono-OFL.txt` |

Recortadas el 2026-12-24 con `fonttools` 4.69.1 y `brotli` 1.2.1. Lo que no esté en el recorte sale con la letra de reserva.

```sh
U="U+0020-007E,U+00A0-017F,U+0192,U+02C6,U+02DA,U+02DC,U+2010-2015,U+2018-201E,U+2020-2022,U+2026,U+2030,U+2032,U+2033,U+2039,U+203A,U+2044,U+20AC,U+2122,U+2190-2193,U+2212,U+2215,U+2248,U+2260,U+2264,U+2265,U+FEFF,U+FFFD"

# Literata: peso de 400 a 700 y tamaño óptico completo.
python -m fontTools.varLib.instancer Literata.ttf wght=400:700 -o Literata-i.ttf
python -m fontTools.subset Literata-i.ttf --unicodes="$U" --flavor=woff2 --output-file=Literata-latin.woff2 \
  --layout-features="kern,mark,mkmk,ccmp,locl,liga,lnum,tnum,pnum,rvrn,case"

# Commit Mono: peso de 400 a 700, sin cursiva.
python -m fontTools.varLib.instancer CommitMono.ttf wght=400:700 ital=0 -o CommitMono-i.ttf
python -m fontTools.subset CommitMono-i.ttf --unicodes="$U" --flavor=woff2 --output-file=CommitMono-latin.woff2 \
  --layout-features="ccmp,locl,mark,mkmk"
```
