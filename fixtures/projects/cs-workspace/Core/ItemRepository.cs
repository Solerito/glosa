using System.Collections.Generic;
using Newtonsoft.Json;

namespace Store.Core;

public class ItemRepository : IItemRepository
{
    private readonly List<Item> _items = new();

    public Item Find(string name) => _items.Find(item => item.Name == name);

    public void Save(Item item) => _items.Add(item.Copy());
}
