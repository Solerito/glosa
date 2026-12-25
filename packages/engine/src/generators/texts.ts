// Los textos de los documentos que se generan. Lo demás del motor no lleva palabras.
import type { Confidence, CoverageReason, SymbolKind } from "../model/project";

export const KINDS: Record<SymbolKind, string> = {
  class: "Clase",
  interface: "Interfaz",
  struct: "Estructura",
  record: "Registro",
  enum: "Enumeración",
  "enum-member": "Valor de enumeración",
  "type-alias": "Alias de tipo",
  function: "Función",
  method: "Método",
  constructor: "Constructor",
  property: "Propiedad",
  field: "Campo",
  constant: "Constante",
  delegate: "Delegado",
  event: "Evento",
  namespace: "Espacio de nombres",
  variable: "Variable",
};

export const CERTAINTY: Record<Confidence, string> = {
  exact: "segura",
  inferred: "probable",
  ambiguous: "dudosa",
};

export const REASONS: Record<CoverageReason, string> = {
  exported: "se exporta",
  endpoint: "atiende un endpoint",
  called: "lo llaman",
  complex: "complejo",
};

export const TEXTS = {
  index: "Índice",
  modules: "Módulos",
  noModules: "Sin módulos.",
  root: "Raíz del proyecto",
  readme: "README",
  endpoints: "Endpoints",
  coverage: "Cobertura",
  dependencies: "Dependencias",
  imports: "Importa",
  importedBy: "Lo importan",
  symbols: "Símbolos",
  noSymbols: "Sin símbolos",
  undocumented: "Sin documentar",
  inheritsDoc: "Hereda la documentación (`@inheritDoc`).",
  inheritsXmlDoc: "Hereda la documentación (`<inheritdoc/>`).",
  exported: "Se exporta",
  line: "línea",
  lineHeader: "Línea",
  lines: "líneas",
  deprecated: "Obsoleto",
  parameter: "Parámetro",
  rest: "resto",
  type: "Tipo",
  description: "Descripción",
  returns: "Devuelve",
  errors: "Errores",
  example: "Ejemplo",
  inherits: "Hereda de",
  inheritedBy: "Lo heredan",
  calls: "Llama a",
  maybeCalls: "Puede que llame a",
  calledBy: "Lo llaman",
  maybeCalledBy: "Puede que lo llamen",
  possible: "posible",
  method: "Método",
  path: "Ruta",
  file: "Archivo",
  handler: "Atiende",
  framework: "Marco",
  certainty: "Certeza",
  module: "Módulo",
  symbol: "Símbolo",
  documented: "Documentados",
  byModule: "Por módulo",
  missing: "Sin documentar, de más a menos importante",
  reasons: "Por qué importa",
  nothingToCount: "No hay símbolos que contar.",
  nothingToCountInRead: "No hay símbolos que contar en lo que se ha podido leer.",
  nothingRead: "No se ha podido leer ningún archivo de código, así que no se sabe qué hay dentro.",
  someUnread: (count: number) =>
    count === 1
      ? "1 archivo de código no se ha podido leer: lo que tenga dentro no está aquí."
      : `${count} archivos de código no se han podido leer: lo que tengan dentro no está aquí.`,
  summary: (documented: number, total: number) =>
    `Documentados: ${documented} de ${total} (${Math.floor((documented * 100) / total)} %).`,
};
