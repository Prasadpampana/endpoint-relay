param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$app = Join-Path $stage 'EndpointRelay'
New-Item -ItemType Directory -Path "$app/runtime" -Force | Out-Null
try {
  foreach ($item in 'server','dist','docs','package-lock.json','Start EndpointRelay.cmd','README.md','LICENSE','package.json') {
    Copy-Item -LiteralPath (Join-Path $project $item) -Destination $app -Recurse
  }
  npm.cmd ci --prefix $app --omit=dev --ignore-scripts --no-audit
  if ($LASTEXITCODE) { throw 'Cannot install server dependencies' }
  $runtime = (Get-Command node.exe).Source
  Copy-Item -LiteralPath $runtime -Destination "$app/runtime/node.exe"
  $version = & $runtime --version
  Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile "$app/runtime/LICENSE.txt"
  Compress-Archive -LiteralPath $app -DestinationPath $Destination -Force
} finally {
  if ((Resolve-Path $stage).Path -eq $stage -and (Split-Path $stage -Leaf) -match '^[a-f0-9-]{36}$') {
    Remove-Item -LiteralPath $stage -Recurse -Force
  }
}
