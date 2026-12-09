using System;
using System.Diagnostics;
using System.IO;

class PixyLauncher {
    static int Main(string[] args) {
        string appDir = AppDomain.CurrentDomain.BaseDirectory;
        string scriptPath = Path.Combine(appDir, "dist", "index.js");

        if (!File.Exists(scriptPath)) {
            scriptPath = Path.Combine(appDir, "index.js");
        }

        if (!File.Exists(scriptPath)) {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine("Error: dist/index.js not found in: " + appDir);
            Console.ResetColor();
            return 1;
        }

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = "node";
        
        string arguments = "\"" + scriptPath + "\"";
        foreach (string arg in args) {
            arguments += " \"" + arg.Replace("\"", "\\\"") + "\"";
        }
        
        psi.Arguments = arguments;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = false;

        try {
            using (Process process = Process.Start(psi)) {
                process.WaitForExit();
                return process.ExitCode;
            }
        } catch (Exception ex) {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine("Error running Node.js: " + ex.Message);
            Console.WriteLine("Make sure Node.js is installed and available on PATH (https://nodejs.org).");
            Console.ResetColor();
            return 1;
        }
    }
}
