param(
  [string]$Output = "backend/dist/lambda.zip"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$outputPath = Join-Path $root $Output
$bundlePath = Join-Path $root "backend/dist/lambda.js"

Push-Location $root
try {
  npm run build:backend
  if (-not (Test-Path $bundlePath)) {
    throw "Backend bundle was not created at $bundlePath"
  }
  if (Test-Path $outputPath) {
    Remove-Item $outputPath -Force
  }
  Compress-Archive -Path $bundlePath -DestinationPath $outputPath -CompressionLevel Optimal
  Write-Host "Created $outputPath"
  Write-Host "Upload this ZIP to Lambda and set the handler to lambda.handler."
} finally {
  Pop-Location
}
