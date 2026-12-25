namespace Api.Endpoints;

public static class UserEndpoints
{
    public static RouteGroupBuilder MapUsers(this RouteGroupBuilder group)
    {
        group.MapGet("/", List);
        group.MapGet("/{id:int}", (int id) => id);
        group.MapPost("", Create);
        group.MapDelete("/{id}", Remove).RequireAuthorization();
        return group;
    }

    private static string List() => "";

    private static void Create() { }

    private static void Remove(int id) { }
}
