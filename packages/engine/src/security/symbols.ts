// El mismo tapado, en todo lo de un símbolo que es texto del código o de su comentario (R24 de la
// 1.5). No modifica lo que recibe.
import type { DocComment, Parameter, SymbolNode, TypeText } from "../model/project";
import { isBareName } from "./literals";
import { redactCode, redactSecrets, type SecretOptions } from "./redact";

/** Tapa un texto y lleva la cuenta. */
type Redact = (text: string) => string;

function counting(options: SecretOptions) {
  let total = 0;
  const add = (found: number) => {
    total += found;
  };
  const using =
    (secrets: typeof redactSecrets): Redact =>
    (written) => {
      const { text, count } = secrets(written, options);
      add(count);
      return text;
    };
  return { redact: using(redactSecrets), code: using(redactCode), count: () => total, add };
}

function docWith(doc: DocComment, redact: Redact): DocComment {
  return {
    ...doc,
    summary: redact(doc.summary),
    description: redact(doc.description),
    params: doc.params.map(({ name, text }) => ({ name: redact(name), text: redact(text) })),
    returns: doc.returns === null ? null : redact(doc.returns),
    throws: doc.throws.map(({ type, text }) => ({ type: redact(type), text: redact(text) })),
    examples: doc.examples.map(redact),
    deprecated: doc.deprecated === null ? null : redact(doc.deprecated),
    tags: doc.tags.map(({ name, text }) => ({ name: redact(name), text: redact(text) })),
  };
}

export function redactDoc(
  doc: DocComment,
  options: SecretOptions = {},
): { value: DocComment; count: number } {
  const { redact, count } = counting(options);
  const value = docWith(doc, redact);
  return { value, count: count() };
}

export function redactSymbol<T extends Omit<SymbolNode, "bodyHash">>(
  symbol: T,
  options: SecretOptions = {},
): { value: T; count: number } {
  const { redact, code, count, add } = counting(options);
  /** Tapa `value` leído detrás de `head`, que dice cómo se llama. */
  const named = (head: string, value: string): string => {
    const found = redactCode(head + value, options);
    if (!found.text.startsWith(head)) return code(value);
    add(found.count);
    return found.text.slice(head.length);
  };
  /** En `Annotated[str, Field("x")]` la clave va en el tipo, y sin el nombre no se sabe que lo es. */
  const typed = (type: TypeText | null, name: string) => {
    if (!type) return null;
    const isAnnotated = type.text.includes("Annotated[");
    return { text: isAnnotated ? named(`${name}: `, type.text) : code(type.text) };
  };
  /** El valor por defecto va sin su nombre, y sin él no se sabe que es una contraseña. */
  const defaultOf = ({ name, defaultValue }: Parameter): string | null => {
    if (defaultValue === null) return null;
    // Un nombre o una palabra del lenguaje, como `sentinel` o `default`, no es una clave.
    if (isBareName(defaultValue)) return code(defaultValue);
    return named(`${name} = `, defaultValue);
  };
  const { callable, doc } = symbol;
  const value: T = {
    ...symbol,
    signature: code(symbol.signature),
    decorators: symbol.decorators.map(code),
    typeParameters: symbol.typeParameters.map(code),
    callable: callable && {
      ...callable,
      parameters: callable.parameters.map((parameter) => ({
        ...parameter,
        // Desestructurado, el nombre es el patrón entero, con sus valores por defecto.
        name: code(parameter.name),
        type: typed(parameter.type, parameter.name),
        defaultValue: defaultOf(parameter),
      })),
      returnType: typed(callable.returnType, symbol.name),
      throws: callable.throws.map(({ type, span }) => ({
        type: type === null ? null : code(type),
        span,
      })),
    },
    valueType: typed(symbol.valueType, symbol.name),
    doc: doc && docWith(doc, redact),
  };
  return { value, count: count() };
}
