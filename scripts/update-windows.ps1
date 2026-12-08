param([string]$ProjectPath = (Get-Location).Path, [string]$ReleasePath = '')
$ErrorActionPreference = 'Stop'
$ProjectPath = (Resolve-Path -LiteralPath $ProjectPath).Path
if (-not (Test-Path -LiteralPath (Join-Path $ProjectPath 'api\.env'))) {
  throw 'Choose your existing BoatCore folder containing app, api and api\.env.'
}
if ((Get-Content -LiteralPath (Join-Path $ProjectPath 'package.json') -Raw | ConvertFrom-Json).name -ne 'boatcore') {
  throw 'This is not the BoatCore project folder.'
}
if (Get-NetTCPConnection -State Listen -LocalPort 3000,4000 -ErrorAction SilentlyContinue) {
  throw 'Close the BoatCore API and App terminal windows, then run this updater again.'
}
$backup = Join-Path $ProjectPath ('.boatcore-update-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
if ($ReleasePath) {
  $source = (Resolve-Path -LiteralPath $ReleasePath).Path
  $commit = 'local tested release package'
} else {
  $release = Join-Path ([System.IO.Path]::GetTempPath()) ('boatcore-release-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $release | Out-Null
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -UseBasicParsing -Uri 'https://api.github.com/repos/mageshf51/boatcore/commits/main' -Headers @{ 'User-Agent'='BoatCore-Updater' } -OutFile (Join-Path $release 'commit.json')
  $commit = (Get-Content -LiteralPath (Join-Path $release 'commit.json') -Raw | ConvertFrom-Json).sha
  if ($commit -notmatch '^[a-f0-9]{40}$') { throw 'Invalid GitHub release response.' }
  Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/mageshf51/boatcore/archive/$commit.zip" -OutFile (Join-Path $release 'source.zip')
  Expand-Archive -LiteralPath (Join-Path $release 'source.zip') -DestinationPath $release
  $source = Join-Path $release "boatcore-$commit"
}
$installer = Join-Path $source 'scripts\apply-source-update.mjs'
Write-Host 'Close your BoatCore API/App terminal windows before running this updater.'
$applied = $false
$buildMoved = $false
$modulesMoved = $false
Push-Location $ProjectPath
try {
  & node $installer apply $ProjectPath $source $backup
  if ($LASTEXITCODE -ne 0) { throw 'Source update stopped. Your project was preserved.' }
  $applied = $true
  if (Test-Path -LiteralPath (Join-Path $ProjectPath 'app\.next')) {
    Move-Item -LiteralPath (Join-Path $ProjectPath 'app\.next') -Destination (Join-Path $backup 'app-build')
    $buildMoved = $true
  }
  if (Test-Path -LiteralPath (Join-Path $ProjectPath 'node_modules')) {
    Move-Item -LiteralPath (Join-Path $ProjectPath 'node_modules') -Destination (Join-Path $backup 'node_modules')
    $modulesMoved = $true
  }
  & npm.cmd ci --include=dev --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
  & npm.cmd test
  if ($LASTEXITCODE -ne 0) { throw 'Validation failed.' }
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'Production build failed.' }
  Write-Host "Local code update complete: $commit"
  Write-Host 'Run database\004-pre-trip-expenses.sql in SSMS as your database administrator to add the reporting views.'
  Write-Host 'Then start BoatCore using your existing launcher.'
} catch {
  if ($applied) { & node $installer restore $ProjectPath $backup }
  if ($buildMoved) {
    if (Test-Path -LiteralPath (Join-Path $ProjectPath 'app\.next')) { Remove-Item -LiteralPath (Join-Path $ProjectPath 'app\.next') -Recurse -Force }
    Move-Item -LiteralPath (Join-Path $backup 'app-build') -Destination (Join-Path $ProjectPath 'app\.next')
  }
  if ($modulesMoved) {
    if (Test-Path -LiteralPath (Join-Path $ProjectPath 'node_modules')) { Remove-Item -LiteralPath (Join-Path $ProjectPath 'node_modules') -Recurse -Force }
    Move-Item -LiteralPath (Join-Path $backup 'node_modules') -Destination (Join-Path $ProjectPath 'node_modules')
  }
  throw
} finally { Pop-Location }
