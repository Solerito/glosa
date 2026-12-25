namespace Store.Core;

public static class Text
{
    public static bool IsBlank(this string value) => string.IsNullOrWhiteSpace(value);

    public static string Label(string value) => value.Trim();
}
