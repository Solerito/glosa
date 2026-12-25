using System.Globalization;

namespace Notices;

/// <summary>Cómo se redactan los avisos.</summary>
public static class NoticeText
{
    /// <summary>El aviso de que una bicicleta se puede recoger.</summary>
    /// <param name="customerName">A quién se dirige.</param>
    /// <param name="brand">La marca de la bicicleta.</param>
    /// <param name="totalCents">El importe de la factura, en céntimos.</param>
    public static string ReadyBike(string customerName, string brand, int totalCents) =>
        $"Hola, {customerName}: tu {brand} ya está lista. Son {Euros(totalCents)}.";

    private static string Euros(int cents) =>
        (cents / 100m).ToString("0.00", CultureInfo.GetCultureInfo("es-ES")) + " €";
}
