# Build script for Amon Hen on Windows
# Usage:
#   .\build.ps1            -> Stops running instances, builds with wails build
#   .\build.ps1 -Restart   -> Stops running instances, builds with wails build, launches new build

param (
    [switch]$Restart
)

$ErrorActionPreference = "Stop"

Write-Host "Checking for running instances of Amon Hen..." -ForegroundColor Cyan
$runningProcesses = Get-Process -Name "Amon Hen", "Amon Hen-dev" -ErrorAction SilentlyContinue

if ($runningProcesses) {
    Write-Host "Closing running instances to release file lock..." -ForegroundColor Yellow
    $runningProcesses | Stop-Process -Force
    Start-Sleep -Milliseconds 500
}

Write-Host "Building application with Wails..." -ForegroundColor Cyan
wails build

if ($LASTEXITCODE -ne 0) {
    Write-Error "Wails build failed."
    exit $LASTEXITCODE
}

$exePath = Join-Path $PSScriptRoot "build\bin\Amon Hen.exe"
$iconCheckScript = Join-Path $PSScriptRoot "scripts\Test-WindowsIcon.ps1"

Write-Host "Verifying Windows icon resources..." -ForegroundColor Cyan
& $iconCheckScript -Executable $exePath
if ($LASTEXITCODE -ne 0) {
    Write-Error "Windows icon verification failed for $exePath."
    exit $LASTEXITCODE
}

Write-Host "Build complete: build\bin\Amon Hen.exe" -ForegroundColor Green

if ($Restart) {
    Write-Host "Starting updated Amon Hen..." -ForegroundColor Cyan
    Start-Process -FilePath $exePath
}
