param(
    [Parameter(Mandatory)]
    [string]$Executable
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$referenceIcon = Join-Path $repoRoot 'build\windows\icon.ico'

if (-not (Test-Path -LiteralPath $Executable -PathType Leaf)) {
    Write-Host "[FAIL] Executable not found: $Executable" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path -LiteralPath $referenceIcon -PathType Leaf)) {
    Write-Host "[FAIL] Reference icon not found: $referenceIcon" -ForegroundColor Red
    exit 1
}

$resolvedExe = (Resolve-Path -LiteralPath $Executable).Path
$resolvedRef = (Resolve-Path -LiteralPath $referenceIcon).Path

if (-not ('AmonHen.PeIconInspector' -as [type])) {
    Add-Type -ReferencedAssemblies 'System.Drawing' -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace AmonHen
{
    public static class PeIconInspector
    {
        private const uint LOAD_LIBRARY_AS_DATAFILE = 0x00000002;
        private const uint LOAD_LIBRARY_AS_IMAGE_RESOURCE = 0x00000020;

        public const int RT_ICON = 3;
        public const int RT_GROUP_ICON = 14;

        [UnmanagedFunctionPointer(CallingConvention.Winapi, SetLastError = true)]
        private delegate bool EnumResNameProc(IntPtr hModule, IntPtr lpszType, IntPtr lpszName, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibraryExW(string lpFileName, IntPtr hFile, uint dwFlags);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool FreeLibrary(IntPtr hModule);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool EnumResourceNamesW(IntPtr hModule, IntPtr lpszType, EnumResNameProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint PrivateExtractIconsW(
            string lpszFile,
            int nIconIndex,
            int cxIcon,
            int cyIcon,
            IntPtr[] phicon,
            uint[] piconid,
            uint nIcons,
            uint flags);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool DestroyIcon(IntPtr hIcon);

        public static int CountResourceType(string filePath, int resourceType)
        {
            IntPtr hModule = LoadLibraryExW(filePath, IntPtr.Zero, LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE);
            if (hModule == IntPtr.Zero)
            {
                return -1;
            }

            try
            {
                int count = 0;
                EnumResNameProc callback = (mod, type, name, param) =>
                {
                    count++;
                    return true;
                };
                EnumResourceNamesW(hModule, new IntPtr(resourceType), callback, IntPtr.Zero);
                return count;
            }
            finally
            {
                FreeLibrary(hModule);
            }
        }

        public static byte[] ExtractIconArgb(string filePath, int size)
        {
            IntPtr[] hIcons = new IntPtr[1];
            uint[] iconIds = new uint[1];
            uint extracted = PrivateExtractIconsW(filePath, 0, size, size, hIcons, iconIds, 1, 0);
            if (extracted == 0 || hIcons[0] == IntPtr.Zero)
            {
                return null;
            }

            try
            {
                using (Icon icon = Icon.FromHandle(hIcons[0]))
                using (Bitmap bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb))
                {
                    Rectangle rect = new Rectangle(0, 0, size, size);
                    using (Graphics g = Graphics.FromImage(bmp))
                    {
                        g.Clear(Color.Transparent);
                        g.DrawIcon(icon, rect);
                    }

                    BitmapData data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                    try
                    {
                        int byteCount = Math.Abs(data.Stride) * bmp.Height;
                        byte[] pixels = new byte[byteCount];
                        Marshal.Copy(data.Scan0, pixels, 0, byteCount);
                        return pixels;
                    }
                    finally
                    {
                        bmp.UnlockBits(data);
                    }
                }
            }
            finally
            {
                DestroyIcon(hIcons[0]);
            }
        }

        public static double ComputeDiffRatio(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length)
            {
                return -1;
            }

            int diffPixels = 0;
            int totalPixels = a.Length / 4;
            for (int i = 0; i < a.Length; i += 4)
            {
                if (a[i] != b[i] || a[i + 1] != b[i + 1] || a[i + 2] != b[i + 2] || a[i + 3] != b[i + 3])
                {
                    diffPixels++;
                }
            }

            return totalPixels == 0 ? 0 : (double)diffPixels / totalPixels;
        }
    }
}
'@
}

$failed = $false

Write-Host "Checking Windows icon resources for: $resolvedExe" -ForegroundColor Cyan
Write-Host "Reference icon: $resolvedRef"

$rtIconCount = [AmonHen.PeIconInspector]::CountResourceType($resolvedExe, [AmonHen.PeIconInspector]::RT_ICON)
if ($rtIconCount -gt 0) {
    Write-Host "[PASS] RT_ICON (type 3): $rtIconCount resource(s) found" -ForegroundColor Green
} else {
    Write-Host "[FAIL] RT_ICON (type 3): missing (count=$rtIconCount)" -ForegroundColor Red
    $failed = $true
}

$rtGroupIconCount = [AmonHen.PeIconInspector]::CountResourceType($resolvedExe, [AmonHen.PeIconInspector]::RT_GROUP_ICON)
if ($rtGroupIconCount -gt 0) {
    Write-Host "[PASS] RT_GROUP_ICON (type 14): $rtGroupIconCount resource(s) found" -ForegroundColor Green
} else {
    Write-Host "[FAIL] RT_GROUP_ICON (type 14): missing (count=$rtGroupIconCount)" -ForegroundColor Red
    $failed = $true
}

$exePixels = [AmonHen.PeIconInspector]::ExtractIconArgb($resolvedExe, 32)
$refPixels = [AmonHen.PeIconInspector]::ExtractIconArgb($resolvedRef, 32)

if ($null -eq $refPixels) {
    Write-Host "[FAIL] 32px icon comparison: could not render reference icon ($resolvedRef)" -ForegroundColor Red
    $failed = $true
} elseif ($null -eq $exePixels) {
    Write-Host "[FAIL] 32px icon comparison: executable has no extractable 32px icon" -ForegroundColor Red
    $failed = $true
} else {
    $diffRatio = [AmonHen.PeIconInspector]::ComputeDiffRatio($exePixels, $refPixels)
    if ($diffRatio -eq 0) {
        Write-Host "[PASS] 32px icon comparison: exact pixel match against build/windows/icon.ico" -ForegroundColor Green
    } else {
        $pct = [Math]::Round($diffRatio * 100, 2)
        Write-Host "[FAIL] 32px icon comparison: $pct% of pixels differ from build/windows/icon.ico" -ForegroundColor Red
        $failed = $true
    }
}

if ($failed) {
    exit 1
}

exit 0
