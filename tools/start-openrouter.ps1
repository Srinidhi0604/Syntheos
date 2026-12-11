param([string]$Model='nvidia/nemotron-3.5-super-vl:free')
$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectDir
if([string]::IsNullOrWhiteSpace($env:OPENROUTER_API_KEY)){
    $credentialFile=Join-Path $projectDir 'data\openrouter-key.dpapi'
    if(Test-Path -LiteralPath $credentialFile){
        $secret=(Get-Content -LiteralPath $credentialFile -Raw).Trim() | ConvertTo-SecureString
        $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try{$env:OPENROUTER_API_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)}
    }
}
if([string]::IsNullOrWhiteSpace($env:OPENROUTER_API_KEY)){throw 'Set OPENROUTER_API_KEY or save a Windows DPAPI credential in data/openrouter-key.dpapi first. Get a key at https://openrouter.ai/settings/keys.'}
if($Model -ne 'openrouter/free' -and -not $Model.EndsWith(':free')){throw 'Choose an OpenRouter free model (a :free ID or openrouter/free).'}
$env:OPENROUTER_MODEL=$Model
& java -jar (Join-Path $projectDir 'target\literature-review-0.1.0.jar')
