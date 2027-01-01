using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;

// One private Windows job per service. The engine owns stdin. Losing that
// pipe (even on an engine crash) closes the job and all its descendants.
internal static class Program
{
    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attributes, string? name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int type, IntPtr data, int length);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool member);

    static int Main(string[] args)
    {
        // Windows x64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION. Only LimitFlags is set.
        if (IntPtr.Size != 8 || args.Length == 0) return 125;
        var job = CreateJobObject(IntPtr.Zero, null);
        var limits = Marshal.AllocHGlobal(144);
        Marshal.Copy(new byte[144], 0, limits, 144);
        Marshal.WriteInt32(limits, 16, 0x2000); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, limits, 144) ||
            !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle)) return 125;
        Marshal.FreeHGlobal(limits);
        var info = new ProcessStartInfo(args[0]) {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        foreach (var arg in args.Skip(1)) info.ArgumentList.Add(arg);
        using var child = new Process { StartInfo = info };
        DataReceivedEventHandler write = (_, e) => {
            if (e.Data is string text) Console.WriteLine(JsonSerializer.Serialize(new { text = text[..Math.Min(text.Length, 4096)] }));
        };
        child.OutputDataReceived += write;
        child.ErrorDataReceived += write;
        child.Start();
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        new Thread(() => {
            while (Console.ReadLine() is string line) {
                if (!int.TryParse(line, out int pid)) break;
                bool owned = false;
                try {
                    using var listener = Process.GetProcessById(pid);
                    owned = IsProcessInJob(listener.Handle, job, out var member) && member;
                } catch (Exception) { }
                Console.WriteLine(JsonSerializer.Serialize(new { pid, owned }));
            }
            // Wait for the main process to release its working directory.
            // Closing the private job then terminates any remaining children.
            try {
                if (!child.HasExited) child.Kill();
                child.WaitForExit(700);
            } catch (InvalidOperationException) { }
            Environment.Exit(0);
        }) { IsBackground = true }.Start();
        child.WaitForExit();
        return child.ExitCode;
    }
}
