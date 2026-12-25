using System.Collections.Concurrent;

namespace Notices;

/// <summary>Un aviso ya redactado.</summary>
public record Notice(int Id, string CustomerName, string Text);

/// <summary>Lo que hace falta para redactar un aviso.</summary>
public record NoticeRequest(string CustomerName, string Brand, int TotalCents);

/// <summary>Los avisos preparados, que de momento viven en memoria.</summary>
public class NoticeBoard
{
    private readonly ConcurrentDictionary<int, Notice> notices = new();
    private int lastId;

    /// <summary>Guarda un aviso nuevo y le da número.</summary>
    public Notice Add(string customerName, string text)
    {
        var id = Interlocked.Increment(ref lastId);
        var notice = new Notice(id, customerName, text);
        notices[id] = notice;
        return notice;
    }

    /// <summary>Del más antiguo al más nuevo.</summary>
    public IReadOnlyList<Notice> All() => notices.Values.OrderBy(notice => notice.Id).ToList();

    public Notice? Find(int id) => notices.GetValueOrDefault(id);
}
