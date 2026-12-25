namespace Api.Endpoints;

public static class OrderEndpoints
{
    private const string Prefix = "/orders";

    public static void Map(IEndpointRouteBuilder routes)
    {
        var orders = routes.MapGroup(Prefix);
        orders.MapGet("/{orderId?}", Show);
        orders.MapPut($"{Prefix}/{{id}}", Show);
        orders.MapPatch(Unknown.Route, Show);
    }

    private static void Show() { }
}
