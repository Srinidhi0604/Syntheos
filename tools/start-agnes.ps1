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
if([string]::IsNullOrWhiteSpace($env:AGNES_API_KEY)){throw 'Set AGNES_API_KEY or save a Windows DPAPI credential in data/agnes-key.dpapi.'}
$env:SYNTHEOS_PROVIDER='agnes'
& java -jar (Join-Path $projectDir 'target\literature-review-0.1.0.jar')
