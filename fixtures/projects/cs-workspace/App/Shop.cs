using Newtonsoft.Json.Linq;
using Money = System.Decimal;

namespace Store.App.Services;

public class Shop : ShopBase, IDisposable
{
    private readonly Catalog _catalog;

    public Shop(Catalog catalog) : base("main") => _catalog = catalog;

    public void Run(string name)
    {
        var item = _catalog.Show(name);
        var copy = item.Copy();
        _catalog.Add(copy);
        Log(Label(item.Name));
        base.Log(Kind.Sale.ToString());
    }

    public void Dispose() { }
}
