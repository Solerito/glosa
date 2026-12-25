namespace Store.Core;

public partial class Catalog
{
    private readonly IItemRepository _repository;

    public Catalog(IItemRepository repository) => _repository = repository;

    public Item Show(string name)
    {
        Validate(name);
        return _repository.Find(name);
    }
}
