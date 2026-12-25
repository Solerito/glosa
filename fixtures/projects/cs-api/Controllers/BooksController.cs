using Microsoft.AspNetCore.Mvc;

namespace Api.Controllers;

[ApiController]
[Route(Routes.Books)]
public class BooksController : ControllerBase
{
    private readonly HttpClient _client;
    private readonly Dictionary<string, int> _stock = new();

    public BooksController(HttpClient client) => _client = client;

    [HttpGet, HttpHead]
    public async Task<IActionResult> List()
    {
        await _client.GetAsync("/not/a/route");
        _stock.Add("/neither", 1);
        return Ok();
    }

    [HttpPost, Route("new")]
    [Route("~/books")]
    public IActionResult Create() => Ok();

    [AcceptVerbs("PUT", "PATCH", Route = "{isbn}")]
    public IActionResult Update(string isbn) => Ok();

    [Route("export/{**path}")]
    public IActionResult Export(string path) => File(path, "text/plain");
}
