namespace RemotePad;

// screen.shot: a PNG in Shots.Dir that then goes to the phone as a normal file offer. Capturing is per platform.
static partial class Shots
{
    const int Keep = 20;

    static void Prune()
    {
        var old = new DirectoryInfo(Dir).GetFiles("*.png").OrderByDescending(f => f.CreationTimeUtc).Skip(Keep);
        foreach (var f in old)
        {
            try
            {
                f.Delete();
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Log.Debug($"Couldn't delete old screenshot {f.Name}: {ex.Message}"); // probably being sent right now
            }
        }
    }
}
