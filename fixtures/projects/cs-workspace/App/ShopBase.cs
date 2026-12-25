namespace Store.App.Services;

public abstract class ShopBase
{
    protected ShopBase(string name) { }

    protected void Log(string message) => Console.WriteLine(message);
}

public enum Kind
{
    Sale,
    Return,
}
