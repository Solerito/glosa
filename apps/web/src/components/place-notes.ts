export interface NoteRange {
  startLine: number;
  endLine: number;
}

export interface NoteBox {
  /** Dónde quiere estar el borde de arriba: junto a la punta de su llave. */
  anchor: number;
  height: number;
}

export function isValidRange(
  { startLine, endLine }: NoteRange,
  firstLine: number,
  lineCount: number,
): boolean {
  return (
    Number.isInteger(startLine) &&
    Number.isInteger(endLine) &&
    startLine >= firstLine &&
    startLine <= endLine &&
    endLine <= firstLine + lineCount - 1
  );
}

/** El orden de lectura: por la última línea de cada nota; las que no tienen llave, al final. */
export function orderNotes<Note extends NoteRange>(
  notes: readonly Note[],
  firstLine: number,
  lineCount: number,
): { note: Note; valid: boolean }[] {
  return notes
    .map((note) => ({ note, valid: isValidRange(note, firstLine, lineCount) }))
    .sort((a, b) => {
      if (a.valid !== b.valid) return a.valid ? -1 : 1;
      if (!a.valid) return 0;
      return a.note.endLine - b.note.endLine || a.note.startLine - b.note.startLine;
    });
}

/**
 * Carril de cada llave, para que dos rangos que se pisan no se dibujen uno encima de otro.
 * A partir de `lanes` se comparte el último.
 */
export function braceLanes(ranges: readonly NoteRange[], lanes = 3): number[] {
  const ends: number[] = [];
  const result: number[] = new Array(ranges.length).fill(0);
  const byStart = ranges
    .map((range, index) => ({ ...range, index }))
    .sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
  for (const { startLine, endLine, index } of byStart) {
    const free = ends.findIndex((end) => end < startLine);
    const lane = free === -1 ? Math.min(ends.length, lanes - 1) : free;
    ends[lane] = Math.max(ends[lane] ?? endLine, endLine);
    result[index] = lane;
  }
  return result;
}

/**
 * Borde de arriba de cada nota: en el mismo orden, sin taparse, ninguno por encima de 0 y lo más
 * cerca posible de su ancla (mínimos cuadrados, juntando en bloques las que chocan).
 */
export function placeNotes(notes: readonly NoteBox[], gap: number): number[] {
  const offsets: number[] = [];
  const blocks: { sum: number; count: number }[] = [];
  let offset = 0;
  for (const { anchor, height } of notes) {
    let block = { sum: anchor - offset, count: 1 };
    let previous = blocks.at(-1);
    while (previous && previous.sum / previous.count >= block.sum / block.count) {
      block = { sum: previous.sum + block.sum, count: previous.count + block.count };
      blocks.pop();
      previous = blocks.at(-1);
    }
    blocks.push(block);
    offsets.push(offset);
    offset += height + gap;
  }
  return blocks
    .flatMap(({ sum, count }) => new Array<number>(count).fill(Math.max(0, sum / count)))
    .map((start, index) => start + (offsets[index] ?? 0));
}

export interface MarginBox extends NoteBox {
  /** Altura de la punta de su llave. */
  tip: number;
}

/**
 * En el margen las notas van por la altura de la punta de su llave, no en el orden de lectura: con
 * rangos anidados, el de la última línea dejaría cada nota lejos de su llave. Devuelve cada borde en
 * la posición de su nota; ninguno queda por encima de `floor`.
 */
export function placeInMargin(notes: readonly MarginBox[], gap: number, floor = 0): number[] {
  const sorted = notes.map((note, index) => ({ ...note, index })).sort((a, b) => a.tip - b.tip);
  const tops = placeNotes(
    sorted.map(({ anchor, height }) => ({ anchor: anchor - floor, height })),
    gap,
  );
  const result: number[] = new Array(notes.length).fill(floor);
  sorted.forEach(({ index }, position) => {
    result[index] = (tops[position] ?? 0) + floor;
  });
  return result;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Llave vertical de `top` a `bottom` con la punta a la derecha, y la línea hasta su nota. */
export function bracePath(
  top: number,
  bottom: number,
  x: number,
  noteY: number,
  width: number,
): string {
  const height = bottom - top;
  const radius = Math.min(8, height / 4);
  const beak = Math.min(7, height / 4);
  const tip = top + height / 2;
  const point = x + 8;
  const middle = (point + width) / 2;
  const [y1, y2, mid, end] = [round(top), round(bottom), round(tip), round(noteY)];
  return [
    `M${x - 8} ${y1}Q${x} ${y1} ${x} ${round(top + radius)}`,
    `V${round(tip - beak)}Q${x} ${mid} ${point} ${mid}Q${x} ${mid} ${x} ${round(tip + beak)}`,
    `V${round(bottom - radius)}Q${x} ${y2} ${x - 8} ${y2}`,
    `M${point} ${mid}C${middle} ${mid} ${middle} ${end} ${width - 2} ${end}`,
  ].join("");
}
