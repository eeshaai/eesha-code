using System.Collections.Concurrent;

namespace Eesha.Relay.Tests;

/// <summary>Collects what a hub connection receives, and waits for it.</summary>
public sealed class Inbox<T>
{
    private readonly BlockingCollection<T> items = new();

    public void Add(T item) => items.Add(item);

    public T Next(int ms = 5000) =>
        items.TryTake(out var item, ms) ? item : throw new TimeoutException("Nothing came.");

    /// <summary>True when nothing comes within the time.</summary>
    public bool Quiet(int ms = 500) => !items.TryTake(out _, ms);
}
