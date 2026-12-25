using Notices;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSingleton<NoticeBoard>();

var app = builder.Build();

var notices = app.MapGroup("/notices");
notices.MapGet("/", NoticeEndpoints.List);
notices.MapGet("/{id:int}", NoticeEndpoints.Find);
notices.MapPost("/", NoticeEndpoints.Create);

app.Run();
