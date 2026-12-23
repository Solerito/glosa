export { slugify } from "./slug";
export * from "./store.cjs";

/** @deprecated Usa `Tag`. */
export default function ({ label, ...props }) {
  return <span {...props}>{label}</span>;
}
