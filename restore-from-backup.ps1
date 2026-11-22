[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
    [Parameter(Position = 0)]
    [ValidateNotNullOrEmpty()]
    [string]$Path = 'astronot_chibi_3d_cel_shaded.html',

    [ValidateNotNullOrEmpty()]
    [string]$BackupTag = 'backup-2026-11-22'
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$relativePath = $Path.Replace('\', '/')

if ([System.IO.Path]::IsPathRooted($Path) -or
    @($relativePath.Split('/') | Where-Object { $_ -eq '..' -or $_ -eq '' }).Count -gt 0) {
    throw 'Path harus berupa path relatif di dalam repository.'
}

$objectSpec = "${BackupTag}:$relativePath"
$objectType = & git -C $repositoryRoot cat-file -t $objectSpec 2>$null
if ($LASTEXITCODE -ne 0) {
    throw "File '$relativePath' tidak ditemukan pada backup '$BackupTag'."
}
if ($objectType -ne 'blob') {
    throw "Path '$relativePath' pada backup bukan file."
}

if (-not $PSCmdlet.ShouldProcess($relativePath, "Pulihkan dari backup $BackupTag")) {
    return
}

$targetPath = Join-Path $repositoryRoot ($relativePath.Replace('/', '\'))
if (Test-Path -LiteralPath $targetPath -PathType Container) {
    throw "Path '$relativePath' menunjuk ke folder, bukan file."
}
if (Test-Path -LiteralPath $targetPath -PathType Leaf) {
    $rescueRoot = Join-Path ([System.IO.Path]::GetTempPath()) (
        "astronot-pre-restore-" + [guid]::NewGuid().ToString('N')
    )
    $rescuePath = Join-Path $rescueRoot ($relativePath.Replace('/', '\'))
    $rescueDirectory = Split-Path -Parent $rescuePath
    New-Item -ItemType Directory -Path $rescueDirectory -Force | Out-Null
    Copy-Item -LiteralPath $targetPath -Destination $rescuePath
    Write-Output "Salinan file saat ini: $rescuePath"
}

& git -C $repositoryRoot restore --source $BackupTag --worktree -- $relativePath
if ($LASTEXITCODE -ne 0) {
    throw "Gagal memulihkan '$relativePath' dari '$BackupTag'."
}

Write-Output "File '$relativePath' dipulihkan dari backup '$BackupTag'."
