// Métodos de los tipos de .NET y de LINQ: sin saber de quién son, el nombre no dice nada (R11).

const METHODS: ReadonlySet<string> = new Set(
  // Object, texto, números y conversiones.
  (
    "Equals GetHashCode GetType ToString CompareTo CompareExchange Parse TryParse Format Join " +
    "Split Trim TrimStart TrimEnd Substring Replace StartsWith EndsWith Contains IndexOf " +
    "LastIndexOf ToUpper ToLower ToUpperInvariant ToLowerInvariant PadLeft PadRight Insert " +
    "IsNullOrEmpty IsNullOrWhiteSpace Concat " +
    // Colecciones.
    "Add AddRange Remove RemoveAll RemoveAt Clear Sort Reverse Find FindAll FindIndex Exists " +
    "ForEach ContainsKey ContainsValue TryGetValue TryAdd Push Pop Peek Enqueue Dequeue " +
    "CopyTo GetEnumerator MoveNext AsReadOnly GetValueOrDefault BinarySearch " +
    // LINQ.
    "Aggregate All Any Append Average Cast Chunk Count Distinct DistinctBy ElementAt " +
    "ElementAtOrDefault Except First FirstOrDefault GroupBy GroupJoin Intersect Last " +
    "LastOrDefault LongCount Max MaxBy Min MinBy OfType Order OrderBy OrderByDescending " +
    "Prepend Select SelectMany SequenceEqual Single SingleOrDefault Skip SkipLast SkipWhile " +
    "Sum Take TakeLast TakeWhile ThenBy ThenByDescending ToArray ToDictionary ToHashSet " +
    "ToList ToLookup Union Where Zip AsEnumerable AsQueryable " +
    // Tareas, flujos y recursos.
    "Wait GetAwaiter GetResult ConfigureAwait ContinueWith WhenAll WhenAny Run Delay " +
    "FromResult Read ReadAsync ReadLine ReadToEnd ReadToEndAsync Write WriteAsync WriteLine " +
    "Flush FlushAsync Close Open Dispose DisposeAsync Cancel Start Stop Send SendAsync " +
    "GetAsync PostAsync PutAsync DeleteAsync PatchAsync Invoke InvokeAsync Subscribe " +
    // Entity Framework.
    "AsNoTracking Include ThenInclude SaveChanges SaveChangesAsync ToListAsync " +
    "FirstOrDefaultAsync SingleOrDefaultAsync AnyAsync CountAsync FindAsync AddAsync " +
    "Update UpdateRange RemoveRange"
  ).split(" "),
);

export const isBuiltinMethod = (name: string): boolean => METHODS.has(name);
