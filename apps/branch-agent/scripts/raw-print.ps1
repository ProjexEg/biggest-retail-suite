param([Parameter(Mandatory=$true)][string]$Queue, [Parameter(Mandatory=$true)][string]$Path)
$ErrorActionPreference = 'Stop'
$source = @'
using System;
using System.Runtime.InteropServices;
public class BiggestRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, DOCINFOA di);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);
  public static void Send(string queue, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(queue, out h, IntPtr.Zero)) throw new Exception("OPEN_PRINTER_FAILED:" + Marshal.GetLastWin32Error());
    try {
      DOCINFOA di = new DOCINFOA();
      di.pDocName = "BIGGEST receipt";
      di.pDataType = "RAW";
      if (!StartDocPrinter(h, 1, di)) throw new Exception("START_DOC_FAILED:" + Marshal.GetLastWin32Error());
      try {
        if (!StartPagePrinter(h)) throw new Exception("START_PAGE_FAILED:" + Marshal.GetLastWin32Error());
        IntPtr buf = Marshal.AllocCoTaskMem(data.Length);
        Marshal.Copy(data, 0, buf, data.Length);
        int written;
        bool ok = WritePrinter(h, buf, data.Length, out written);
        Marshal.FreeCoTaskMem(buf);
        if (!ok) throw new Exception("WRITE_FAILED:" + Marshal.GetLastWin32Error());
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
if (-not ('BiggestRawPrinter' -as [type])) { Add-Type -TypeDefinition $source -Language CSharp }
[BiggestRawPrinter]::Send($Queue, [System.IO.File]::ReadAllBytes($Path))
Write-Output 'OK'
