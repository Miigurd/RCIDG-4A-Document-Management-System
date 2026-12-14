param([string]$Compiler)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$release = Join-Path $root 'release'
$runtimeArchive = 'node-v22.24.0-win-x64.zip'
$runtimeSha256 = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
$output = Join-Path $release $version

if (!$Compiler) {
    $available = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    $Compiler = @(
        $available.Source
        "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
        "$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe"
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
        "$env:ProgramFiles\Inno Setup 7\ISCC.exe"
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
}
if (!$Compiler) { throw 'Install Inno Setup or pass the path to ISCC.exe with -Compiler.' }

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE." }
}

New-Item -ItemType Directory -Path $release -Force | Out-Null
New-Item -ItemType Directory -Path $output -Force | Out-Null
$payload = Join-Path $release ('host-payload-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $payload | Out-Null
Push-Location $root
try {
    $archive = Join-Path $payload $runtimeArchive
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v22.24.0/$runtimeArchive" -OutFile $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $runtimeSha256) {
        throw 'The bundled Node.js archive failed SHA-256 verification.'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $payload
    $runtime = Join-Path $payload ([IO.Path]::GetFileNameWithoutExtension($runtimeArchive))
    $node = Join-Path $runtime 'node.exe'
    $npm = Join-Path $runtime 'node_modules\npm\bin\npm-cli.js'
    $package = Join-Path $payload 'package'
    New-Item -ItemType Directory -Path $package | Out-Null
    $previousPath = $env:Path
    $env:Path = "$runtime;$previousPath"
    Invoke-Checked $node @($npm, 'run', 'build')
    if (!(Test-Path -LiteralPath (Join-Path $root 'build\index.html') -PathType Leaf)) {
        throw 'The frontend build did not produce build/index.html.'
    }
    Copy-Item -LiteralPath (Join-Path $root 'build') -Destination $package -Recurse
    Copy-Item -LiteralPath $node -Destination (Join-Path $package 'node.exe')
    Copy-Item -LiteralPath (Join-Path $runtime 'LICENSE') -Destination (Join-Path $package 'Node-LICENSE.txt')
    Copy-Item -LiteralPath @("$PSScriptRoot\host.js", "$PSScriptRoot\host.cmd") -Destination $package

    $server = Join-Path $package 'server'
    New-Item -ItemType Directory -Path $server, "$server\scripts" | Out-Null
    foreach ($entry in @('index.js', 'lib', 'package.json', 'package-lock.json')) {
        Copy-Item -LiteralPath "$root\server\$entry" -Destination $server -Recurse
    }
    Copy-Item -LiteralPath "$root\server\scripts\account-officer.js" -Destination "$server\scripts"
    Copy-Item -LiteralPath "$root\scripts\windows\enable-zerotier-access.ps1" -Destination $package
    Invoke-Checked $node @($npm, 'ci', '--omit=dev', '--prefix', $server)
    Invoke-Checked "$package\node.exe" @('-e', 'require(process.argv[1])', "$server\node_modules\sqlite3")

    Invoke-Checked $Compiler @("/DPayload=$package", "/DDmsVersion=$version", "/O$output", "$PSScriptRoot\dms-host.iss")
} finally {
    if ($null -ne $previousPath) { $env:Path = $previousPath }
    Pop-Location
    $resolvedPayload = (Resolve-Path -LiteralPath $payload).Path
    $resolvedRelease = (Resolve-Path -LiteralPath $release).Path
    if ((Split-Path -Parent $resolvedPayload) -eq $resolvedRelease -and
        (Split-Path -Leaf $resolvedPayload) -match '^host-payload-[0-9a-f-]{36}$') {
        Remove-Item -LiteralPath $resolvedPayload -Recurse -Force
    }
}
