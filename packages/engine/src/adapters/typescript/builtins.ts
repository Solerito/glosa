// Los métodos de los tipos integrados de JavaScript (R8 de la 1.4). Escritos a mano: los del motor
// que ejecuta esto cambian con cada navegador. Faltan a propósito los de tipos poco usados que son
// verbos corrientes, como `register`, `format` o `dispose`: en un proyecto lo normal es que sean
// suyos.
const METHODS = `
  hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString toString valueOf
  apply bind call
  at concat copyWithin entries every fill filter find findIndex findLast findLastIndex flat flatMap
  forEach includes indexOf join keys lastIndexOf map pop push reduce reduceRight reverse shift slice
  some sort splice subarray toReversed toSorted toSpliced unshift values with
  charAt charCodeAt codePointAt endsWith isWellFormed localeCompare match matchAll normalize padEnd
  padStart repeat replace replaceAll search split startsWith substr substring toLocaleLowerCase
  toLocaleUpperCase toLowerCase toUpperCase toWellFormed trim trimEnd trimLeft trimRight trimStart
  toExponential toFixed toPrecision
  exec test
  add clear delete deref get getOrInsert getOrInsertComputed has set
  difference intersection isDisjointFrom isSubsetOf isSupersetOf symmetricDifference union
  catch finally then
  drop next return take throw toArray
  getDate getDay getFullYear getHours getMilliseconds getMinutes getMonth getSeconds getTime
  getTimezoneOffset getUTCDate getUTCDay getUTCFullYear getUTCHours getUTCMilliseconds getUTCMinutes
  getUTCMonth getUTCSeconds setDate setFullYear setHours setMilliseconds setMinutes setMonth
  setSeconds setTime setUTCDate setUTCFullYear setUTCHours setUTCMilliseconds setUTCMinutes
  setUTCMonth setUTCSeconds toDateString toISOString toJSON toLocaleDateString toLocaleTimeString
  toTimeString toUTCString
  getBigInt64 getBigUint64 getFloat16 getFloat32 getFloat64 getInt16 getInt32 getInt8 getUint16
  getUint32 getUint8 setBigInt64 setBigUint64 setFloat16 setFloat32 setFloat64 setInt16 setInt32
  setInt8 setUint16 setUint32 setUint8
`;

const BUILTIN_METHODS: ReadonlySet<string> = new Set(METHODS.trim().split(/\s+/));

export const isBuiltinMethod = (name: string): boolean => BUILTIN_METHODS.has(name);
