using Microsoft.AspNetCore.Mvc;

namespace Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public abstract class CrudController : ControllerBase
{
    [HttpGet]
    public virtual IActionResult List() => Ok();

    [HttpGet("{id}")]
    public IActionResult Get(int id) => Ok();

    [HttpDelete("{id:int}")]
    public IActionResult Delete(int id) => NoContent();
}
