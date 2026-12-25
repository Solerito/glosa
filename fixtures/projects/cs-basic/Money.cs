using System;

namespace Glosa.Fixtures.Catalog;

/** <summary>Un importe en una moneda.</summary> */
public readonly record struct Money(decimal Amount, string Currency = "EUR")
{
    public static Money operator +(Money left, Money right) =>
        left.Currency == right.Currency
            ? left with { Amount = left.Amount + right.Amount }
            : throw new InvalidOperationException("Monedas distintas");

    public static implicit operator decimal(Money money) => money.Amount;

    public static explicit operator Money(decimal amount) => new(amount);

    public override string ToString() => $"{Amount} {Currency}";
}

/// <summary>Precio con impuestos.</summary>
/// <param name="rate">El tipo, entre 0 y 1.</param>
public class TaxedPrice(decimal rate) : IComparable<TaxedPrice>
{
    public decimal Rate { get; } = rate;

    public Money Apply(Money price) => price with { Amount = price.Amount * (1 + rate) };

    public int CompareTo(TaxedPrice? other) => Rate.CompareTo(other?.Rate ?? 0);

    public string Describe(int tier) => tier switch
    {
        0 => "exento",
        1 or 2 => "reducido",
        _ when tier > 10 => throw new ArgumentOutOfRangeException(nameof(tier)),
        _ => "general",
    };
}

public struct Point
{
    public int X;
    public int Y;

    public Point(int x, int y)
    {
        X = x;
        Y = y;
    }
}
