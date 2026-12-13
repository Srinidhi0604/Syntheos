$ErrorActionPreference='Stop'
$dir=Join-Path $PSScriptRoot '..\data\wan'
New-Item -ItemType Directory -Force $dir | Out-Null
function Save-Component($name,$url,$hash){
    $path=Join-Path $dir $name
    if(Test-Path $path){if((Get-FileHash $path).Hash -eq $hash){return}}
    curl.exe -fsSL --retry 3 -C - -o "$path.part" $url
    if($LASTEXITCODE -ne 0 -or (Get-FileHash "$path.part").Hash -ne $hash){throw "Download or checksum failed for $name"}
    Move-Item -LiteralPath "$path.part" -Destination $path -Force
}
Save-Component 'runtime.zip' 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1236-da52b0f/sd-master-da52b0f-bin-win-vulkan-x64.zip' '9bc3a8b4e4b062d88472936126322059b8e6182545c841d5231fffe9d4ba4984'
Expand-Archive (Join-Path $dir 'runtime.zip') -DestinationPath $dir -Force
if(!(Test-Path (Join-Path $dir 'ffmpeg.exe'))){
    $deps=Join-Path $dir 'dependencies'
    python -m pip install --target $deps imageio-ffmpeg==0.8.2
    if($LASTEXITCODE -ne 0){throw 'FFmpeg installation failed'}
    $encoder=Get-ChildItem (Join-Path $deps 'imageio_ffmpeg/binaries/ffmpeg*.exe') | Select-Object -First 1
    Copy-Item -LiteralPath $encoder.FullName -Destination (Join-Path $dir 'ffmpeg.exe')
}
function Save-Weight($repo,$file,$name){
    $meta=Invoke-RestMethod "https://huggingface.co/api/models/${repo}?blobs=true"
    $hash=($meta.siblings | Where-Object rfilename -eq $file).lfs.sha256
    if(!$hash){throw "Missing hash for $file"}
    Save-Component $name "https://huggingface.co/$repo/resolve/$($meta.sha)/$file" $hash
}
Save-Weight 'Comfy-Org/Wan_2.1_ComfyUI_repackaged' 'split_files/vae/wan_2.1_vae.safetensors' 'vae.safetensors'
Save-Weight 'samuelchristlie/Wan2.1-T2V-1.3B-GGUF' 'Wan2.1-T2V-1.3B-Q5_K_M.gguf' 'wan.gguf'
Save-Weight 'city96/umt5-xxl-encoder-gguf' 'umt5-xxl-encoder-Q3_K_M.gguf' 't5.gguf'
