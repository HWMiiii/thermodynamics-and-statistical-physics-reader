param([Parameter(Mandatory)][string]$OutputDirectory, [Parameter(Mandatory)][string]$SdkRoot)
$ErrorActionPreference = 'Stop'
$work = $PSScriptRoot
$sdk = [IO.Path]::GetFullPath($SdkRoot)
& (Join-Path $work 'icon.ps1')
$target = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $target | Out-Null
$core = Join-Path $sdk 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$forms = Join-Path $sdk 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
Copy-Item -LiteralPath $core -Destination $target -Force
Copy-Item -LiteralPath $forms -Destination $target -Force
Copy-Item -LiteralPath (Join-Path $sdk 'runtimes\win-x64\native\WebView2Loader.dll') -Destination $target -Force
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$exe = Join-Path $target 'ThermoReader.exe'
$arguments = @('/nologo','/target:winexe','/platform:x64','/optimize+','/debug-','/codepage:65001',('/out:' + $exe),('/win32manifest:' + (Join-Path $work 'src\app.manifest')),
 '/reference:System.dll','/reference:System.Core.dll','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/reference:System.IO.Compression.dll',
 ('/reference:' + $core),('/reference:' + $forms),
 ('/resource:' + (Join-Path $work 'build\book.hwm') + ',BookPayload'),
 ('/resource:' + (Join-Path $work 'build\content-manifest.json') + ',BookManifest'),
 ('/resource:' + (Join-Path $work 'build\content-manifest.sig') + ',BookSignature'),
 ('/resource:' + (Join-Path $work 'src\reader-bridge.js') + ',NativeReaderBridge'),
 (Join-Path $work 'src\ReleaseVerifier.cs'),(Join-Path $work 'src\BookStore.cs'),(Join-Path $work 'src\ReaderApp.cs'),(Join-Path $work 'src\RuntimeSupport.cs'),(Join-Path $work 'private\GeneratedSecrets.cs'))

if (Test-Path -LiteralPath (Join-Path $work 'build\reader.ico')) { $arguments += '/win32icon:' + (Join-Path $work 'build\reader.ico') }
& $csc @arguments
if ($LASTEXITCODE -ne 0) { throw 'App compilation failed.' }
$config = '<?xml version="1.0" encoding="utf-8"?><configuration><startup useLegacyV2RuntimeActivationPolicy="true"><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.8"/></startup></configuration>'
[IO.File]::WriteAllText($exe + '.config', $config, [Text.UTF8Encoding]::new($false))
Write-Output ([PSCustomObject]@{mode='release';exe=$exe;bytes=(Get-Item -LiteralPath $exe).Length} | ConvertTo-Json)
