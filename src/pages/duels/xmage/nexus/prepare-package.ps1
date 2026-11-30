param(
  [Parameter(Mandatory = $true)][string]$XMageLab,
  [Parameter(Mandatory = $true)][string]$ProxyLab
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../../../../..')).Path
$source = (Resolve-Path -LiteralPath $XMageLab).Path
$security = (Resolve-Path -LiteralPath $ProxyLab).Path
$proxy = Join-Path $security 'mage-proxy-1.4.63-manateca-webview.jar'
$expected = '00A72EF4694107A88E225C12596DAB2430A3BA089FDBA02FC5E35E5BF8CD73C9'
if ((Get-FileHash -LiteralPath $proxy).Hash -ne $expected) { throw 'Unexpected Mage.Proxy hash' }
$version = Get-Content -LiteralPath (Join-Path $source 'server/version.json') -Raw | ConvertFrom-Json
if ($version.xmage -ne '1.4.63-V1' -or $version.gitSha -ne 'c1c445e') { throw 'Unexpected XMage version' }
$javaRelease = Get-Content -LiteralPath (Join-Path $source 'jre/release') -Raw
if ($javaRelease -notmatch '(?m)^JAVA_VERSION="17\.0\.20\.1"') { throw 'Unexpected Java version' }

$stage = Join-Path $repo ('src-tauri/target/xmage-stage-' + [guid]::NewGuid().ToString('N'))
$destination = Join-Path $repo 'src-tauri/bin/xmage'
$archive = Join-Path $destination 'runtime-v071.tar.gz'
$tar = Join-Path ([Environment]::SystemDirectory) 'tar.exe'
New-Item -ItemType Directory -Path $stage, $destination, (Join-Path $stage 'server/config'), (Join-Path $stage 'proxy/web') -Force | Out-Null
function Copy-Tree($from, $to) {
  & robocopy.exe $from $to /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP
  if ($LASTEXITCODE -ge 8) { throw "Failed to stage $from" }
}
try {
  Copy-Tree (Join-Path $source 'jre') (Join-Path $stage 'jre')
  foreach ($folder in 'classes','lib','plugins','extensions') {
    $from = Join-Path $source "server/$folder"
    if (Test-Path -LiteralPath $from) { Copy-Tree $from (Join-Path $stage "server/$folder") }
  }
  Copy-Item -LiteralPath (Join-Path $source 'server/version.json') -Destination (Join-Path $stage 'server/version.json')
  Copy-Item -LiteralPath (Join-Path $repo 'src-tauri/src/duels/xmage_config.xml') -Destination (Join-Path $stage 'server/config/config.xml')
  Copy-Item -LiteralPath $proxy -Destination (Join-Path $stage 'proxy/mage-proxy.jar')
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'LICENSE.nexus.txt') -Destination (Join-Path $stage 'LICENSE.nexus.txt')
  $pending = Join-Path $destination ('runtime-' + [guid]::NewGuid().ToString('N') + '.part')
  & $tar -czf $pending -C $stage .
  if ($LASTEXITCODE -ne 0) { throw 'Runtime archive creation failed' }
  $digest = (Get-FileHash -LiteralPath $pending).Hash.ToLowerInvariant()
  Move-Item -LiteralPath $pending -Destination $archive -Force
  Set-Content -LiteralPath (Join-Path $destination 'runtime-v071.sha256') -Value $digest -Encoding ascii
  Get-Item -LiteralPath $archive | Select-Object FullName,Length
  $digest
} finally {
  $resolved = (Resolve-Path -LiteralPath $stage).Path
  $target = (Resolve-Path -LiteralPath (Join-Path $repo 'src-tauri/target')).Path
  if ([IO.Path]::GetDirectoryName($resolved) -eq $target -and [IO.Path]::GetFileName($resolved) -like 'xmage-stage-*') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
