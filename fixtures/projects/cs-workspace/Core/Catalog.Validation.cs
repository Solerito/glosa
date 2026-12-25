using System;

namespace Store.Core;

public partial class Catalog
{
    private void Validate(string name)
    {
        if (name.IsBlank()) throw new ArgumentException(name);
    }

    public void Add(Item item) => _repository.Save(item);
}
