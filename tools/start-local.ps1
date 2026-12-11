param([string]$Model='evidencelab-local')
$ErrorActionPreference='Stop'
$projectDir=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectDir
$env:OLLAMA_HOST='127.0.0.1:11434'
$env:OLLAMA_VULKAN='1'
$env:OLLAMA_NO_CLOUD='true'
$env:OLLAMA_CONTEXT_LENGTH='8192'
$env:OLLAMA_MODELS=Join-Path $projectDir 'data\ollama-models'
$env:OPENAI_BASE_URL='http://127.0.0.1:11434/v1'
$env:OPENAI_MODEL=$Model
try{Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 | Out-Null}catch{
    Start-Process -FilePath (Join-Path $projectDir 'tools\ollama\ollama.exe') -ArgumentList 'serve' -WindowStyle Hidden -RedirectStandardOutput (Join-Path $projectDir 'data\ollama.log') -RedirectStandardError (Join-Path $projectDir 'data\ollama-errors.log')
    Start-Sleep -Seconds 3
}
& java -jar (Join-Path $projectDir 'target\literature-review-0.1.0.jar')
