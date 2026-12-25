using Api.Endpoints;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
var app = builder.Build();

app.MapGet("/", () => "ok");
app.MapGet("/health", Health.Check);
app.MapMethods("/ping", new[] { "HEAD", "OPTIONS" }, Health.Check);

var api = app.MapGroup("/api").WithTags("api");
api.MapGroup("/users").MapUsers();
OrderEndpoints.Map(api);
app.MapControllers();
app.Run();
