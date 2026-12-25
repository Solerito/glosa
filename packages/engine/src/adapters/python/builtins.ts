// Los métodos de los tipos integrados de Python (R10 de la 3.2), sacados de `dir()` en Python
// 3.14.5: textos, colecciones, números, excepciones, generadores, propiedades y archivos.
const METHODS = `
  aclose add add_note append as_integer_ratio asend athrow bit_count bit_length capitalize
  casefold cast center clear close conjugate copy count decode deleter derive detach difference
  difference_update discard encode endswith expandtabs extend fileno find flush format format_map
  from_bytes from_number fromhex fromkeys get getter hex index indices insert intersection
  intersection_update is_integer isalnum isalpha isascii isatty isdecimal isdigit isdisjoint
  isidentifier islower isnumeric isprintable isspace issubset issuperset istitle isupper items
  join keys ljust lower lstrip maketrans partition peek pop popitem read read1 readable readinto
  readinto1 readline readlines reconfigure release remove removeprefix removesuffix replace resize
  reverse rfind rindex rjust rpartition rsplit rstrip seek seekable send setdefault setter sort
  split splitlines startswith strip subgroup swapcase symmetric_difference
  symmetric_difference_update tell throw title to_bytes tobytes tolist toreadonly translate
  truncate union update upper values with_traceback writable write writelines zfill
`;

const BUILTIN_METHODS: ReadonlySet<string> = new Set(METHODS.trim().split(/\s+/));

/** Los `__x__` también: son del lenguaje, y cualquier objeto los tiene. */
export const isBuiltinMethod = (name: string): boolean =>
  BUILTIN_METHODS.has(name) || (name.startsWith("__") && name.endsWith("__"));

/** Llamarlos da un objeto del lenguaje, y no algo del proyecto. */
const TYPES: ReadonlySet<string> = new Set(
  "bool bytearray bytes complex dict float frozenset int list object open set str tuple".split(" "),
);

export const isBuiltinType = (name: string): boolean => TYPES.has(name);

// Los nombres que el lenguaje ya tiene, sacados de `dir(builtins)` en Python 3.14.5.
const NAMES = `
  ArithmeticError AssertionError AttributeError BaseException BaseExceptionGroup BlockingIOError
  BrokenPipeError BufferError BytesWarning ChildProcessError ConnectionAbortedError ConnectionError
  ConnectionRefusedError ConnectionResetError DeprecationWarning EOFError Ellipsis EncodingWarning
  EnvironmentError Exception ExceptionGroup False FileExistsError FileNotFoundError
  FloatingPointError FutureWarning GeneratorExit IOError ImportError ImportWarning IndentationError
  IndexError InterruptedError IsADirectoryError KeyError KeyboardInterrupt LookupError MemoryError
  ModuleNotFoundError NameError None NotADirectoryError NotImplemented NotImplementedError OSError
  OverflowError PendingDeprecationWarning PermissionError ProcessLookupError PythonFinalizationError
  RecursionError ReferenceError ResourceWarning RuntimeError RuntimeWarning StopAsyncIteration
  StopIteration SyntaxError SyntaxWarning SystemError SystemExit TabError TimeoutError True
  TypeError UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError
  UnicodeTranslateError UnicodeWarning UserWarning ValueError Warning WindowsError ZeroDivisionError
  abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile
  complex copyright credits delattr dict dir divmod enumerate eval exec exit filter float format
  frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len
  license list locals map max memoryview min next object oct open ord pow print property quit range
  repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip
`;

const BUILTIN_NAMES: ReadonlySet<string> = new Set(NAMES.trim().split(/\s+/));

export const isBuiltinName = (name: string): boolean => BUILTIN_NAMES.has(name);
