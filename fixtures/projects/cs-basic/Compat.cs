using System;
using System.Diagnostics.CodeAnalysis;

namespace Glosa.Fixtures.Old
{
    /// <summary>Lo que queda de la versión anterior.</summary>
    [Serializable, Obsolete("Usa Shelf<T>.")]
    public partial class Store
    {
        [field: NonSerialized]
        public int Size { get; set; }

        [return: NotNull]
        public string Title() => "almacén";

#if NET8_0_OR_GREATER
        public void Modern() { }
#else
        public void Legacy() { }
#endif

        #region Palabras reservadas
        public void @lock(int @object) { }
        #endregion

        partial void OnLoad();

        private protected void Reset() { }

        file static class Helper { }
    }
}

namespace Glosa.Fixtures.Compat
{
    internal static class Extensions
    {
        public static string? Shout(this string? text) => text?.ToUpperInvariant();
    }

    public record Person(string Name)
    {
        public string Name { get; init; } = Name.Trim();
    }

    record class Pet(string Name, params string[] Toys);
}
