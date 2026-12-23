# Run the local stack against this checkout's data. Keep the existing key process-local.
$priorAgnes=$env:AGNES_API_KEY
try {
$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectDir
if([string]::IsNullOrWhiteSpace($env:AGNES_API_KEY)){
    $credentialFile=Join-Path $projectDir 'data\agnes-key.dpapi'
    if(Test-Path -LiteralPath $credentialFile){
        $secret=(Get-Content -LiteralPath $credentialFile -Raw).Trim() | ConvertTo-SecureString
        $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try{$env:AGNES_API_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)}
    }
}

    docker compose -f compose.yaml -f compose.local.yaml up -d --build --wait
    if($LASTEXITCODE -ne 0){throw 'Platform startup failed. Check docker compose logs.'}
} finally {
    $env:AGNES_API_KEY=$priorAgnes
}
