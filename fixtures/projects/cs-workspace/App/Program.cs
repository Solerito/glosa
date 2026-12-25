using Store.App.Services;

var repository = new ItemRepository();
var shop = new Shop(new Catalog(repository));
shop.Run("pen");
Console.WriteLine(Label(Describe()));

static string Describe() => "shop";
