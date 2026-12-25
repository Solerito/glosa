using Microsoft.AspNetCore.Mvc;

namespace Api.Controllers;

public class AuthorsController : CrudController
{
    public override IActionResult List() => Ok();

    [HttpPost("[action]")]
    public IActionResult Import() => Ok();

    [NonAction]
    public void Reset() { }
}
