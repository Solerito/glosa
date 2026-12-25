using System;
using Glosa.Fixtures.Catalog;

var price = new TaxedPrice(0.21m);
Console.WriteLine(Format(price.Apply(new Money(10))));

static string Format(Money money)
{
    string Round(decimal value) => value.ToString("0.00");
    return $"{Round(money.Amount)} {money.Currency}";
}

async System.Threading.Tasks.Task<int> Wait(int milliseconds = 100)
{
    await System.Threading.Tasks.Task.Delay(milliseconds);
    return milliseconds;
}

public partial class Program { }
