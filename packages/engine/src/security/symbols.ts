// El mismo tapado, en todo lo de un símbolo que es texto del código o de su comentario (R24 de la
// 1.5). No modifica lo que recibe.
import type { DocComment, Parameter, SymbolNode, TypeText } from "../model/project";
import { redactSecrets, type SecretOptions } from "./redact";

/** Tapa un texto y lleva la cuenta. */
type Redact = (text: string) => string;

function counting(options: SecretOptions) {
  let total = 0;
  const add = (found: number) => {
    total += found;
  };
  const redact: Redact = (written) => {
    const { text, count } = redactSecrets(written, options);
    add(count);
    return text;
  };
  return { redact, count: () => total, add };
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
  const { redact, count, add } = counting(options);
  const typed = (type: TypeText | null) => (type ? { text: redact(type.text) } : null);
  /** El valor por defecto va sin su nombre, y sin él no se sabe que es una contraseña. */
  const defaultOf = ({ name, defaultValue }: Parameter): string | null => {
    if (defaultValue === null) return null;
    const head = `${name} = `;
    const found = redactSecrets(head + defaultValue, options);
    if (!found.text.startsWith(head)) return redact(defaultValue);
    add(found.count);
    return found.text.slice(head.length);
  };
  const { callable, doc } = symbol;
  const value: T = {
    ...symbol,
    signature: redact(symbol.signature),
    decorators: symbol.decorators.map(redact),
    typeParameters: symbol.typeParameters.map(redact),
    callable: callable && {
      ...callable,
      parameters: callable.parameters.map((parameter) => ({
        ...parameter,
        // Desestructurado, el nombre es el patrón entero, con sus valores por defecto.
        name: redact(parameter.name),
        type: typed(parameter.type),
        defaultValue: defaultOf(parameter),
      })),
      returnType: typed(callable.returnType),
      throws: callable.throws.map(({ type, span }) => ({
        type: type === null ? null : redact(type),
        span,
      })),
    },
    valueType: typed(symbol.valueType),
    doc: doc && docWith(doc, redact),
  };
  return { value, count: count() };
}
