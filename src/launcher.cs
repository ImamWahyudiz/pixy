using System;
using System.Diagnostics;
using System.IO;

class PixyLauncher {
    // Everything after the program name, with its leading space
    static string RawArguments(string commandLine) {
        bool quoted = false;
        int i = 0;
        for (; i < commandLine.Length && (quoted || !char.IsWhiteSpace(commandLine[i])); i++) {
            if (commandLine[i] == '"') quoted = !quoted;
        }
        return commandLine.Substring(i);
    }

    static int Main(string[] args) {
        string appDir = AppDomain.CurrentDomain.BaseDirectory;
        string scriptPath = Path.Combine(appDir, "dist", "index.js");

        if (!File.Exists(scriptPath)) {
            scriptPath = Path.Combine(appDir, "index.js");
        }

        if (!File.Exists(scriptPath)) {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.Error.WriteLine("Error: dist/index.js not found in: " + appDir);
            Console.ResetColor();
            return 1;
        }

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = "node";
        
        // Pass the arguments on exactly as typed. Rebuilding them from args[] would need the full
        // Windows quoting rules, or "C:\\my dir\\" would swallow the options after it.
        psi.Arguments = "\"" + scriptPath + "\"" + RawArguments(Environment.CommandLine);
        psi.UseShellExecute = false;
        psi.CreateNoWindow = false;

        try {
            using (Process process = Process.Start(psi)) {
                process.WaitForExit();
                return process.ExitCode;
            }
        } catch (Exception ex) {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.Error.WriteLine("Error running Node.js: " + ex.Message);
            Console.Error.WriteLine("Make sure Node.js is installed and available on PATH (https://nodejs.org).");
            Console.ResetColor();
            return 1;
        }
    }
}
