<# Upload the current artwork before deploying V90. Without -Upload, only verifies S3. #>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('notify-dev', 'notify-test', 'notify-prod')]
  [string]$Bucket,
  [string]$Endpoint = 'https://commonservices.objectstore.gov.bc.ca',
  [string]$Profile,
  [switch]$Upload
)

$ErrorActionPreference = 'Stop'
$assetDirectory = Join-Path $PSScriptRoot 'assets/email-logos'
$prefix = 'logos/2026-11/'
$codes = @('ID', 'AGRI', 'AG', 'CFD', 'CITZ', 'ECON', 'ECC', 'EMPR', 'ENV', 'FIN', 'FOR', 'HLTH', 'IRR', 'LOCL', 'PSEL', 'PSSG', 'SDEV', 'MOTI', 'WLRO')
$expectedNames = foreach ($code in $codes) {
  $stem = if ($code -eq 'ID') { 'BCID' } else { "BC_$code" }
  foreach ($extension in @('svg', 'png')) { "$($stem)_H_RGB_pos.$extension" }
}
$files = @(Get-ChildItem -LiteralPath $assetDirectory -File)
if ($files.Count -ne 38 -or (Compare-Object ($expectedNames | Sort-Object) ($files.Name | Sort-Object))) {
  throw 'Expected exactly the 38 current SVG/PNG assets. Upload cancelled.'
}
$awsOptions = @('--endpoint-url', $Endpoint, '--region', 'ca-central-1', '--no-cli-pager')
if ($Profile) { $awsOptions += @('--profile', $Profile) }

foreach ($file in $files) {
  $key = $prefix + $file.Name
  $mimeType = if ($file.Extension -eq '.svg') { 'image/svg+xml' } else { 'image/png' }
  if ($Upload) {
    # Refuse to overwrite different existing artwork at this revision.
    $listing = & aws s3api list-objects-v2 --bucket $Bucket --prefix $key --output json @awsOptions
    if ($LASTEXITCODE -ne 0) { throw "Cannot inspect s3://$Bucket/$key" }
    $exists = @((($listing -join "`n") | ConvertFrom-Json).Contents | Where-Object { $_.Key -eq $key }).Count -gt 0
    if (-not $exists) {
      & aws s3 cp $file.FullName "s3://$Bucket/$key" --content-type $mimeType --only-show-errors @awsOptions
      if ($LASTEXITCODE -ne 0) { throw "Upload failed: $key" }
    }
  }

  $headOutput = & aws s3api head-object --bucket $Bucket --key $key --output json @awsOptions
  if ($LASTEXITCODE -ne 0) { throw "Object missing or unreadable: $key" }
  $metadata = ($headOutput -join "`n") | ConvertFrom-Json
  if ($metadata.ContentLength -ne $file.Length -or $metadata.ContentType -ne $mimeType) {
    throw "Size or content-type mismatch: $key. Do not deploy."
  }

  # Verify actual remote bytes, not just metadata. Only this script's temp file is removed.
  $verificationFile = [System.IO.Path]::GetTempFileName()
  try {
    & aws s3api get-object --bucket $Bucket --key $key $verificationFile @awsOptions | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Download verification failed: $key" }
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $verificationFile -Algorithm SHA256).Hash) {
      throw "SHA256 mismatch: $key. Existing revision objects were not overwritten; do not deploy."
    }
  } finally {
    Remove-Item -LiteralPath $verificationFile
  }
  Write-Host "Verified s3://$Bucket/$key"
}
Write-Host "Verified all 38 logo objects in $Bucket. This script does not change the database or delete S3 objects."
