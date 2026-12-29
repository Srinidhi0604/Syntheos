# Run the local stack against this checkout's data. Keep the existing keys process-local.
# Each setting comes from the environment, or from a file only this Windows user can open. Notes: a dedicated Gemini key takes priority for OCR. Agnes handles OCR otherwise and runs research.
$keyFiles=[ordered]@{
    AGNES_API_KEY='agnes-key.dpapi'
    SYNTHEOS_NOTES_GEMINI_KEY='notes-gemini-key.dpapi'
    SYNTHEOS_NOTES_AGNES_KEY='notes-agnes-key.dpapi'
}
$prior=@{}
foreach($name in $keyFiles.Keys){$prior[$name]=[Environment]::GetEnvironmentVariable($name)}
try {
$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectDir
foreach($name in $keyFiles.Keys){
    $credentialFile=Join-Path $projectDir "data\$($keyFiles[$name])"
    if([string]::IsNullOrWhiteSpace($prior[$name]) -and (Test-Path -LiteralPath $credentialFile)){
        try{$secret=(Get-Content -LiteralPath $credentialFile -Raw).Trim() | ConvertTo-SecureString}
        catch{Write-Warning "data\$($keyFiles[$name]) was saved by another Windows user or PC. Save the key again to use it.";continue}
        $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try{[Environment]::SetEnvironmentVariable($name,[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer).Trim())}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)}
    }
}

    docker compose -f compose.yaml -f compose.local.yaml up -d --build --wait
    if($LASTEXITCODE -ne 0){throw 'Platform startup failed. Check docker compose logs.'}
} finally {
    foreach($name in $keyFiles.Keys){[Environment]::SetEnvironmentVariable($name,$prior[$name])}
}
