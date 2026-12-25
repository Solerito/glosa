using System.Collections.Generic;

namespace Store.Core;

public interface IItemRepository
{
    Item Find(string name);
    void Save(Item item);
}
