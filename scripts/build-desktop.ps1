$ErrorActionPreference = "Stop"

$Root = Resolve-Path "$PSScriptRoot\.."
$DesktopDir = "$Root\apps\desktop"
$ToolsDir = "$Root\tools\aven-wake-detector"

Write-Host "=== LifeOS Desktop (Electron) Production Build Pipeline ==="

# 1. Build Rust Wake Detector CLI (skip if currently running and release binary exists)
Write-Host "[1/4] Building Aven Wake Word Detector binary..."
$WakeExe = "$ToolsDir\target\release\aven-wake-detector.exe"
$WakeRunning = Get-Process -Name "aven-wake-detector" -ErrorAction SilentlyContinue
if ($WakeRunning -and (Test-Path $WakeExe)) {
    Write-Host "  -> aven-wake-detector.exe is currently running; reusing existing release binary."
} else {
    Push-Location "$ToolsDir"
    try {
        cargo build --release
        if ($LASTEXITCODE -ne 0) { throw "Cargo build failed" }
    } finally {
        Pop-Location
    }
}

# 2. Generate Desktop Icons
Write-Host "[2/4] Generating desktop icons..."
Push-Location "$Root"
try {
    node scripts/generate-desktop-icons.mjs
    if ($LASTEXITCODE -ne 0) { throw "Icon generation failed" }
} finally {
    Pop-Location
}

# 3. Clean stale dist/stage and Compile Electron TypeScript
Write-Host "[3/4] Compiling Electron main and preload bundles..."
Push-Location "$DesktopDir"
try {
    if (Test-Path "$DesktopDir\stage") {
        Remove-Item -Recurse -Force "$DesktopDir\stage"
    }
    if (Test-Path "$DesktopDir\dist") {
        Remove-Item -Recurse -Force "$DesktopDir\dist"
    }
    pnpm run build
    if ($LASTEXITCODE -ne 0) { throw "Electron TypeScript build failed" }
} finally {
    Pop-Location
}

# 4. Package Windows NSIS Installer (.exe)
Write-Host "[4/4] Packaging Electron Windows Installer (.exe)..."
Push-Location "$DesktopDir"
try {
    $env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
    pnpm run package
    if ($LASTEXITCODE -ne 0) { throw "Electron Builder packaging failed" }
} finally {
    Pop-Location
}

$Pkg = Get-Content "$DesktopDir\package.json" -Raw | ConvertFrom-Json
Write-Host "=== Electron Desktop Build Complete ==="
Write-Host "Installer: $DesktopDir\release\LifeOS-Setup-$($Pkg.version).exe"
