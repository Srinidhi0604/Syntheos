$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectDir
python tools/install_ollama_runtime.py
if($LASTEXITCODE -ne 0){throw 'Ollama runtime installation failed'}
$env:OLLAMA_HOST='127.0.0.1:11434'
$env:OLLAMA_VULKAN='1'
$env:OLLAMA_NO_CLOUD='true'
$env:OLLAMA_MODELS=Join-Path $projectDir 'data\ollama-models'
New-Item -ItemType Directory -Force data | Out-Null
try{Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 | Out-Null}catch{
    Start-Process -FilePath (Join-Path $projectDir 'tools\ollama\ollama.exe') -ArgumentList 'serve' -WindowStyle Hidden -RedirectStandardOutput (Join-Path $projectDir 'data\ollama.log') -RedirectStandardError (Join-Path $projectDir 'data\ollama-errors.log')
    Start-Sleep -Seconds 3
}
& (Join-Path $projectDir 'tools\ollama\ollama.exe') pull qwen3:0.6b
if($LASTEXITCODE -ne 0){throw 'Model download failed; rerun to resume'}
python tools/activate_local_model.py
if($LASTEXITCODE -ne 0){throw 'Local inference activation failed'}
Write-Output 'Local AI setup complete. Build the jar, then run tools/start-local.ps1.'
