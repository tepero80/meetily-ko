using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

internal static class CodexDouble
{
    private static int Main(string[] arguments)
    {
        string log = Environment.GetEnvironmentVariable("MEETILY_CODEX_TEST_LOG");
        if (String.IsNullOrEmpty(log) || !Path.IsPathRooted(log)
            || arguments.Length == 0 || arguments[0] != "exec")
        {
            return 2;
        }
        File.AppendAllText(log, "started" + Environment.NewLine);
        byte[] input;
        using (var buffer = new MemoryStream())
        {
            Console.OpenStandardInput().CopyTo(buffer);
            input = buffer.ToArray();
        }
        string expected = Environment.GetEnvironmentVariable("MEETILY_CODEX_TEST_LAST_SEGMENT");
        bool containsLast = !String.IsNullOrEmpty(expected) && Encoding.UTF8.GetString(input).Contains(expected);
        using (var sha = SHA256.Create())
        {
            string hash = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
            File.AppendAllText(log, String.Format("input {0} {1} {2}{3}", input.Length, hash, containsLast, Environment.NewLine));
        }
        Thread.Sleep(2500);
        string control = Environment.GetEnvironmentVariable("MEETILY_CODEX_TEST_MODE_FILE");
        if (!String.IsNullOrEmpty(control) && File.Exists(control))
        {
            if (File.ReadAllText(control).Trim() == "fail") return 7;
        }
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.Write("## 결정사항\n\n- Windows 테스트 회의록입니다.\n");
        return 0;
    }
}
