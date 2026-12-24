// Las únicas palabras que llevan los grafos. Los tipos, nombres y firmas son los del código.

export const DIAGRAM_TEXTS = {
  moreMembers: (count: number) => `y ${count} más`,
  primaryKey: "PK",
  foreignKey: "FK",
  root: "Raíz del proyecto",
  services: "Servicios de Docker",
  languages: (ids: string[]) => `Lenguajes: ${ids.join(", ")}`,
  modules: (count: number) => `Módulos: ${count}`,
  endpoints: (count: number) => `Endpoints: ${count}`,
  tables: (count: number) => `Tablas: ${count}`,
};
