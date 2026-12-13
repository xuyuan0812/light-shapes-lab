$ErrorActionPreference = 'Stop'
$previewRoot = $PSScriptRoot
$previewUrl = 'http://127.0.0.1:8765/dist/index.html'

function Test-PhysicsPreview {
    try {
        $previewResponse = Invoke-WebRequest -Uri $previewUrl -UseBasicParsing -TimeoutSec 2
        return $previewResponse.StatusCode -eq 200 -and $previewResponse.Content.Contains('id="assistantPanel"')
    } catch {
        return $false
    }
}

if (-not (Test-PhysicsPreview)) {
    if (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Port 8765 is used by another application. No process was stopped.'
    }
    $previewPython = (Get-Command python -ErrorAction Stop).Source
    Start-Process -FilePath $previewPython `
        -ArgumentList @('-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', ('"' + $previewRoot + '"')) `
        -WorkingDirectory $previewRoot -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $previewRoot 'preview.stdout.log') `
        -RedirectStandardError (Join-Path $previewRoot 'preview.stderr.log') | Out-Null
    for ($previewAttempt = 0; $previewAttempt -lt 20; $previewAttempt++) {
        if (Test-PhysicsPreview) { break }
        Start-Sleep -Milliseconds 250
    }
}
if (-not (Test-PhysicsPreview)) { throw 'Preview did not start. Check preview.stderr.log.' }
Write-Output "Preview ready: $previewUrl"
