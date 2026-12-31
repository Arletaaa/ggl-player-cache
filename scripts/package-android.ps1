$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'extension'
$version = (Get-Content (Join-Path $source 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
$key = Join-Path $root 'extension.pem'
$crx = Join-Path $root 'extension.crx'
$target = Join-Path $root 'releases'
if (Test-Path -LiteralPath $crx) { throw 'Move extension.crx out of the project root first.' }
if (!(Test-Path -LiteralPath $key) -and (Test-Path "$target/ggl-player-cache-android-*.crx")) {
  throw 'Restore the original extension.pem before building an update.'
}
$profile = Join-Path $env:TEMP ('ggl-pack-' + [guid]::NewGuid())
$arguments = @("--user-data-dir=`"$profile`"", "--pack-extension=`"$source`"", '--no-first-run','--no-default-browser-check')
if (Test-Path -LiteralPath $key) { $arguments += "--pack-extension-key=`"$key`"" }
$process = Start-Process -FilePath $chrome -WindowStyle Hidden -ArgumentList $arguments -PassThru
if (!$process.WaitForExit(30000) -or $process.ExitCode -ne 0 -or !(Test-Path $crx)) { throw 'Chrome packaging failed' }
New-Item -Path $target -ItemType Directory -Force | Out-Null
$file = Join-Path $target "ggl-player-cache-android-v$version.crx"
Move-Item -LiteralPath $crx -Destination $file -Force
Get-FileHash -LiteralPath $file -Algorithm SHA256 | Format-List
