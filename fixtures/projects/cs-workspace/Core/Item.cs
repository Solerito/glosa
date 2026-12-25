namespace Store.Core;

public class Item
{
    public string Name { get; set; } = "";
    public decimal Price { get; set; }

    public Item Copy() => new() { Name = Name, Price = Price };
}
