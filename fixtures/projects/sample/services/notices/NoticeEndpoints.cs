namespace Notices;

/// <summary>Lo que atiende cada ruta de avisos.</summary>
public static class NoticeEndpoints
{
    public static IResult List(NoticeBoard board) => Results.Ok(board.All());

    public static IResult Find(int id, NoticeBoard board)
    {
        var notice = board.Find(id);
        return notice is null ? Results.NotFound() : Results.Ok(notice);
    }

    /// <summary>Prepara el aviso de que una bicicleta está lista.</summary>
    public static IResult Create(NoticeRequest request, NoticeBoard board)
    {
        if (string.IsNullOrWhiteSpace(request.CustomerName) || string.IsNullOrWhiteSpace(request.Brand))
        {
            return Results.BadRequest("Faltan el nombre del cliente o la marca de la bicicleta");
        }
        var text = NoticeText.ReadyBike(request.CustomerName, request.Brand, request.TotalCents);
        var notice = board.Add(request.CustomerName, text);
        return Results.Created($"/notices/{notice.Id}", notice);
    }
}
