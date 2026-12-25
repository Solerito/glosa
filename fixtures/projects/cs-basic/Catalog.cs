using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Glosa.Fixtures.Catalog;

/// <summary>Algo que guarda elementos.</summary>
/// <typeparam name="T">Lo que guarda.</typeparam>
public interface IShelf<T>
{
    /// <summary>Cuántos hay.</summary>
    int Count { get; }

    /// <summary>Guarda uno.</summary>
    /// <param name="item">El que se guarda.</param>
    /// <exception cref="ShelfFullException">No cabe ninguno más.</exception>
    void Add(T item);
}

/// <summary>
/// Estantería con un tope. Usa <see cref="Add(T)"/> para llenarla.
/// </summary>
/// <remarks>
/// No es segura entre hilos.
/// <list type="bullet">
///   <item><term>Tope</term><description>el de <c>MaxItems</c>.</description></item>
/// </list>
/// </remarks>
public abstract class Shelf<T> : IShelf<T>
    where T : class, new()
{
    public const int MaxItems = 100, MinItems = 0;
    private static readonly List<Shelf<T>> All = new();
    protected List<T> items = new(), removed;
    internal string? label;

    public event EventHandler? Filled, Emptied;

    public event EventHandler<T> Added
    {
        add { }
        remove { }
    }

    protected Shelf(string name = "estantería")
    {
        if (string.IsNullOrEmpty(name)) throw new ArgumentException("name");
        Name = name;
    }

    ~Shelf() { }

    public string Name { get; init; }

    public int Count => items.Count;

    public virtual bool IsFull { get => Count >= MaxItems; private set { } }

    public T this[int index] => items[index];

    int IShelf<T>.Count => Count;

    /// <inheritdoc/>
    public virtual void Add(T item)
    {
        if (IsFull || item is null) throw new ShelfFullException(Name);
        items.Add(item);
    }

    void IShelf<T>.Add(T item) => Add(item);

    /// <summary>Recorre lo que hay.</summary>
    /// <returns>Cada elemento, en orden.</returns>
    public IEnumerable<T> Walk()
    {
        foreach (var item in items)
        {
            if (item != null && !removed.Contains(item)) yield return item;
        }
    }

    /// <summary>Cuenta lo que cumple.</summary>
    /// <param name="predicate">La condición.</param>
    /// <returns>El número, o <see langword="null"/> si está vacía.</returns>
    /// <example>
    /// <code>
    /// var total = await shelf.CountAsync(x => true);
    /// </code>
    /// </example>
    public async Task<int?> CountAsync(Func<T, bool> predicate)
    {
        await Task.Yield();
        var total = 0;
        for (var i = 0; i < Count; i++)
        {
            total += predicate(items[i]) ? 1 : 0;
        }
        return total > 0 ? total : null;
    }

    protected abstract void Sort(ref int from, out int moved, in int to, params int[] rest);

    public enum State
    {
        /// <summary>Sin nada.</summary>
        Empty,
        Partial = 1,
        Full,
    }
}

public sealed class ShelfFullException : Exception
{
    public ShelfFullException(string shelf) : base($"La estantería {shelf} está llena.") { }
}

public delegate void ShelfChanged<in T>(IShelf<T> shelf) where T : class;
