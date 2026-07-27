param(
    [string]$Proxy = "http://127.0.0.1:7890",
    [ValidateSet("recovered-success", "coherent-chrome146-macos")]
    [string]$HeaderProfile = "recovered-success",
    [string]$Query = "lipid nanoparticle mRNA delivery"
)

$ErrorActionPreference = "Stop"

$experimentDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$pytrCommit = "080bc590b1229c7a51e827ebbf1339f0d50b94ea"
$pytrDir = Join-Path $env:TEMP "s2-waf-pytr-$($pytrCommit.Substring(0, 12))"

if (-not (Test-Path -LiteralPath $pytrDir)) {
    git clone --filter=blob:none https://github.com/pytr-org/pytr.git $pytrDir
}

$origin = git -C $pytrDir remote get-url origin
if ($origin -ne "https://github.com/pytr-org/pytr.git") {
    throw "Unexpected pytr origin at $pytrDir`: $origin"
}

$head = git -C $pytrDir rev-parse HEAD
if ($head -ne $pytrCommit) {
    git -C $pytrDir fetch --depth 1 origin $pytrCommit
    git -C $pytrDir checkout --detach $pytrCommit
}

$env:S2_PYTR_SRC = $pytrDir

uv run --isolated --python 3.12 `
    --with "curl_cffi==0.15.0" `
    --with cryptography `
    python (Join-Path $experimentDir "revalidate_s2.py") `
    --proxy $Proxy `
    --header-profile $HeaderProfile `
    --query $Query

if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
