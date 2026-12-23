using System.Collections.Generic;
using System.Linq;

namespace Glosa.Fixtures;

public record Book(string Title, string Author, bool Available = true);

/// <summary>Catálogo de una biblioteca.</summary>
public sealed class Library
{
    private readonly List<Book> _books = new();

    public int Count => _books.Count;

    public void Add(Book book) => _books.Add(book);

    public IReadOnlyList<Book> FindByAuthor(string author)
    {
        return _books.Where(b => b.Author == author && b.Available).ToList();
    }
}
