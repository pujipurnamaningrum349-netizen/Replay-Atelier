<#
.SYNOPSIS
    将单一源码真源 (C:\GitHub\Replay-Atelier) 安全同步到本机运行目录 (C:\Users\123\AppData\Local\Programs\Replay-Atelier)。

.DESCRIPTION
    - 严禁镜像删除，保留目标目录中的个人数据、录像、Demo、数据库、日志、运行环境与安装包。
    - 对比文本文件时自动忽略 LF/CRLF 换行符差异，避免无意义的覆盖写入。
    - 支持 -DryRun（仅预览）与 -CheckOnly（仅校验是否有真实内容差异，有差异时返回退出码 1）。
    - 仅在显式传入 -CleanStaleWebAssets 时，才将未被引用的旧哈希 JS/CSS 移入目标目录 backups\web-assets 下的独立备份目录。
#>

[CmdletBinding()]
param(
    [string]$SourceDir = "",
    [string]$TargetDir = "C:\Users\123\AppData\Local\Programs\Replay-Atelier",
    [switch]$DryRun,
    [switch]$CheckOnly,
    [switch]$CleanStaleWebAssets
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($SourceDir)) {
    $SourceDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
} else {
    $SourceDir = (Resolve-Path $SourceDir).Path
}
$TargetDir = [System.IO.Path]::GetFullPath($TargetDir).TrimEnd('\')
$SourceDir = [System.IO.Path]::GetFullPath($SourceDir).TrimEnd('\')

if ($SourceDir.Equals($TargetDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Error "源目录与目标目录相同 ($SourceDir)。请在源码仓库 C:\GitHub\Replay-Atelier 中运行本脚本，或显式传入 -SourceDir。"
    exit 2
}

if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) {
    Write-Error "源目录不存在: $SourceDir"
    exit 2
}

if (-not (Test-Path -LiteralPath $TargetDir -PathType Container)) {
    Write-Error "目标目录不存在: $TargetDir"
    exit 2
}

$excludeRootDirs = @(
    '.git', 'local-data', 'data', 'dist', 'media', 'tools', 'python',
    'node_modules', '__pycache__', '.pytest_cache', '.venv', 'venv',
    '.vite', '.vitest-cache', 'coverage', '.cs2-insight', 'logs',
    'backups', 'cache', 'tmp', 'temp', 'publish'
)

$excludeExts = @(
    '.exe', '.dll', '.pyc', '.pyo', '.log', '.db', '.sqlite', '.sqlite3',
    '.dem', '.mp4', '.mkv', '.avi', '.mov', '.wav', '.zip', '.7z', '.rar',
    '.bak', '.tmp', '.key', '.pem', '.pfx', '.p12', '.jks', '.keystore', '.ppk'
)

$textExts = @(
    '.py', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.json', '.css',
    '.html', '.md', '.txt', '.yml', '.yaml', '.toml', '.ini', '.cfg',
    '.ps1', '.bat', '.cmd', '.sh', '.iss', '.isl', '.svg', '.xml', '.cs',
    '.csproj', '.gi', '.vsndevts', '.default', '.pov', '.gitignore'
)

function Test-ExcludedPath {
    param(
        [string]$RelativePath,
        [bool]$IsDirectory
    )

    $norm = $RelativePath.Replace('/', '\').TrimStart('\')
    if ([string]::IsNullOrEmpty($norm)) { return $false }

    $parts = $norm.Split('\')
    $top = $parts[0]

    # 顶层忽略目录
    if ($excludeRootDirs -contains $top) { return $true }

    # 任意层级的缓存/依赖/临时目录
    for ($i = 0; $i -lt $parts.Length; $i++) {
        $seg = $parts[$i]
        if (-not $IsDirectory -and $i -eq ($parts.Length - 1)) { break }
        if ($seg -in @('.git', 'node_modules', '__pycache__', '.pytest_cache', '.venv', 'venv', '.vite', '.vitest-cache', 'local-data', 'publish', '.ssh', '.aws', '.gnupg', '.secrets')) {
            return $true
        }
    }

    # queue-update 同步活跃桌面壳、前端源码与两份剪辑配置（与 .gitignore 保持一致）
    if ($top -ieq 'queue-update' -and $parts.Length -ge 2) {
        $sub = $parts[1]
        # Vite imports these two JSON contracts directly from queue-update/backend.
        if ($sub -ieq 'backend') {
            $base = 'queue-update\backend\app\features\lite_cut\contracts'
            if ($IsDirectory) {
                return -not ($base + '\').StartsWith(($norm + '\'), [StringComparison]::OrdinalIgnoreCase)
            }
            return $norm -notin @(
                "$base\lite_cut_effect_contract.json",
                "$base\lite_cut_project_contract.json"
            )
        }
        if ($sub -notin @('tray', 'frontend')) { return $true }
        if ($sub -ieq 'tray' -and $parts.Length -ge 3) {
            if ($parts[2] -like 'qa-*' -or $parts[2] -ieq 'before') { return $true }
        }
        if ($sub -ieq 'frontend' -and $parts.Length -ge 3) {
            if ($parts[2] -in @('node_modules', 'dist', '.vite', '.vitest-cache')) { return $true }
        }
    }

    if ($IsDirectory) { return $false }

    $fileName = $parts[$parts.Length - 1]
    $ext = [System.IO.Path]::GetExtension($fileName).ToLowerInvariant()

    if ($excludeExts -contains $ext) { return $true }
    # Only match file names, never log secret contents.
    if ($fileName -match '^(\.env.*|\.cs2-insight-github-token|\.npmrc|\.pypirc|\.netrc|_netrc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519))$') { return $true }
    if ($fileName -match '^(cs2-insight\.config\.json|local\.settings\.json|credentials|secrets?)$') { return $true }
    if ($fileName -match '(^|[._-])(credentials?|secrets?|local)\.(json|toml|ini|ya?ml|conf|cfg|properties)$|\.(local|db-(wal|shm|journal)|sqlite3?-(wal|shm|journal))$') { return $true }
    if ($fileName -match '^Thumbs\.db$|^desktop\.ini$|^\.DS_Store$') { return $true }

    return $false
}

function Test-FilesEqual {
    param(
        [string]$PathA,
        [string]$PathB
    )

    $itemA = Get-Item -LiteralPath $PathA -Force
    $itemB = Get-Item -LiteralPath $PathB -Force
    $ext = $itemA.Extension.ToLowerInvariant()
    $name = $itemA.Name

    if ($textExts -contains $ext -or $name -in @('.gitignore', 'LICENSE')) {
        $textA = [System.IO.File]::ReadAllText($PathA).Replace("`r`n", "`n").Replace("`r", "`n")
        $textB = [System.IO.File]::ReadAllText($PathB).Replace("`r`n", "`n").Replace("`r", "`n")
        return ($textA -ceq $textB)
    }

    if ($itemA.Length -ne $itemB.Length) { return $false }
    $hashA = (Get-FileHash -LiteralPath $PathA -Algorithm SHA256).Hash
    $hashB = (Get-FileHash -LiteralPath $PathB -Algorithm SHA256).Hash
    return ($hashA -eq $hashB)
}

function Get-CandidateFiles {
    param([string]$RootDir)

    $result = New-Object System.Collections.Generic.List[string]
    $stack = New-Object System.Collections.Stack
    $stack.Push($RootDir)

    while ($stack.Count -gt 0) {
        $current = $stack.Pop()
        $entries = Get-ChildItem -LiteralPath $current -Force -ErrorAction Stop
        foreach ($entry in $entries) {
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            $rel = $entry.FullName.Substring($RootDir.Length).TrimStart('\')
            if ($entry.PSIsContainer) {
                if (Test-ExcludedPath -RelativePath $rel -IsDirectory $true) { continue }
                $stack.Push($entry.FullName)
            } else {
                if (Test-ExcludedPath -RelativePath $rel -IsDirectory $false) { continue }
                $result.Add($rel)
            }
        }
    }

    return $result
}

# Do not follow links into runtime data when comparing, writing or archiving.
$checkedDirs = @{}
function Assert-SyncDestination([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    if (!$full.StartsWith($TargetDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "目标路径越界: $full"
    }
    $parent = [IO.Path]::GetDirectoryName($full)
    while ($parent -and !$checkedDirs.ContainsKey($parent)) {
        if ([IO.Directory]::Exists($parent) -and ([IO.File]::GetAttributes($parent) -band [IO.FileAttributes]::ReparsePoint)) {
            throw "目标目录是链接，停止同步: $parent"
        }
        $checkedDirs[$parent] = $true
        if ($parent -ieq $TargetDir) { break }
        $parent = [IO.Path]::GetDirectoryName($parent)
    }
    if ([IO.File]::Exists($full) -and ([IO.File]::GetAttributes($full) -band [IO.FileAttributes]::ReparsePoint)) {
        throw "目标文件是链接，停止同步: $full"
    }
}

$sourceFiles = @(Get-CandidateFiles -RootDir $SourceDir | Sort-Object)
if (!$sourceFiles.Count) { throw '源码目录中没有可同步文件。' }
$toCopy = New-Object System.Collections.Generic.List[PSCustomObject]
$sameCount = 0

foreach ($rel in $sourceFiles) {
    $srcPath = Join-Path $SourceDir $rel
    $dstPath = Join-Path $TargetDir $rel
    Assert-SyncDestination $dstPath

    if (-not (Test-Path -LiteralPath $dstPath -PathType Leaf)) {
        $toCopy.Add([PSCustomObject]@{ Action = "NEW"; RelativePath = $rel; Src = $srcPath; Dst = $dstPath })
        continue
    }

    if (Test-FilesEqual -PathA $srcPath -PathB $dstPath) {
        $sameCount++
    } else {
        $toCopy.Add([PSCustomObject]@{ Action = "UPD"; RelativePath = $rel; Src = $srcPath; Dst = $dstPath })
    }
}

# Only Vite-style hashed CSS/JS files can be retired. Evaluate the web tree
# as it will look after the copy, including files kept only by the target.
function Get-StaleWebAssets {
    $srcAssets = Join-Path $SourceDir 'web\assets'
    $dstAssets = Join-Path $TargetDir 'web\assets'
    $srcIndex = Join-Path $SourceDir 'web\index.html'
    if (![IO.File]::Exists($srcIndex) -or ![IO.Directory]::Exists($srcAssets) -or ![IO.Directory]::Exists($dstAssets)) { return }
    Assert-SyncDestination (Join-Path $dstAssets 'probe.js')
    $current = @{}
    $pending = New-Object 'System.Collections.Generic.Queue[string]'
    $text = '\.(html?|[cm]?js|css|json|webmanifest|svg|xml|txt)$'
    foreach ($rel in $sourceFiles) {
        if ($rel -notlike 'web\*') { continue }
        $current[$rel] = $true
        if ($rel -match $text) { $pending.Enqueue((Join-Path $SourceDir $rel)) }
    }
    if (!$current.ContainsKey('web\index.html') -or !($current.Keys -like 'web\assets\*.js')) { return }
    $candidates = @{}
    $dirs = New-Object 'System.Collections.Generic.Stack[string]'
    $dirs.Push((Join-Path $TargetDir 'web'))
    while ($dirs.Count) {
        foreach ($item in (Get-ChildItem -LiteralPath $dirs.Pop() -Force -ErrorAction Stop)) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                Write-Warning '网页目录存在链接，跳过旧资源清理。'
                return
            }
            if ($item.PSIsContainer) { $dirs.Push($item.FullName); continue }
            $rel = $item.FullName.Substring($TargetDir.Length + 1)
            if ($current.ContainsKey($rel)) { continue }
            if ($item.DirectoryName -ieq $dstAssets -and $item.Name -cmatch '^[a-zA-Z0-9_][a-zA-Z0-9_.-]*-([a-zA-Z0-9_-]{8})\.(js|css)$' -and
                ![IO.File]::Exists((Join-Path $srcAssets $item.Name))) {
                $candidates[$item.FullName] = $Matches[1]
            } elseif ($item.Name -match $text -and !(Test-ExcludedPath $rel $false)) {
                $pending.Enqueue($item.FullName)
            }
        }
    }
    # A hash can be embedded in a dynamic import or split from its basename.
    # Follow references through retained target-only modules, including cycles.
    while ($pending.Count -and $candidates.Count) {
        $body = [IO.File]::ReadAllText($pending.Dequeue())
        foreach ($candidate in @($candidates.Keys)) {
            if ($body.IndexOf($candidates[$candidate], [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                $pending.Enqueue($candidate)
                $candidates.Remove($candidate)
            }
        }
    }
    foreach ($file in ($candidates.Keys | Sort-Object)) { $file.Substring($TargetDir.Length + 1) }
}

$staleWebAssets = @(Get-StaleWebAssets)

Write-Output "源目录: $SourceDir"
Write-Output "目标目录: $TargetDir"
Write-Output "扫描文件: $($sourceFiles.Count) | 内容一致(含仅换行符差异): $sameCount | 待同步: $($toCopy.Count) | 可归档的旧网页资源: $($staleWebAssets.Count)"

if ($toCopy.Count -gt 0) {
    Write-Output "--- 待同步清单 ---"
    foreach ($item in $toCopy) {
        Write-Output "  [$($item.Action)] $($item.RelativePath)"
    }
}

if ($CleanStaleWebAssets -and ($DryRun -or $CheckOnly)) {
    foreach ($rel in $staleWebAssets) { Write-Output "  [ARCHIVE] $rel" }
}
if ($CheckOnly) {
    if ($toCopy.Count -gt 0) {
        Write-Output "校验未通过: 发现 $($toCopy.Count) 个文件存在真实内容差异。"
        exit 1
    }
    Write-Output "校验通过: 两个目录源码与文档内容一致（无代差）。"
    exit 0
}

if ($DryRun) {
    Write-Output "DryRun 模式: 未写入或删除任何文件。"
    exit 0
}

$copiedCount = 0
foreach ($item in $toCopy) {
    $parent = Split-Path -Path $item.Dst -Parent
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    Copy-Item -LiteralPath $item.Src -Destination $item.Dst -Force
    $copiedCount++
}

$archived = 0
if ($CleanStaleWebAssets -and $staleWebAssets.Count) {
    # Recheck after writing. Never delete personal files or overwrite backups.
    $checkedDirs.Clear()
    $reviewed = @(Get-StaleWebAssets)
    $folder = Join-Path $TargetDir ('backups\web-assets\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N'))
    $assets = [IO.Path]::GetFullPath((Join-Path $TargetDir 'web\assets'))
    foreach ($rel in $staleWebAssets) {
        if ($rel -notin $reviewed) { continue }
        $full = [IO.Path]::GetFullPath((Join-Path $TargetDir $rel))
        $backup = [IO.Path]::GetFullPath((Join-Path $folder ([IO.Path]::GetFileName($full))))
        if ([IO.Path]::GetDirectoryName($full) -ine $assets -or [IO.Path]::GetDirectoryName($backup) -ine $folder) { throw '资源路径异常。' }
        Assert-SyncDestination $full
        Assert-SyncDestination $backup
        [IO.Directory]::CreateDirectory($folder) | Out-Null
        [IO.File]::Move($full, $backup)
        $archived++
    }
    if ($archived) { Write-Output "可从此目录恢复旧资源: $folder" }
}
Write-Output "同步完成: 已更新/新增 $copiedCount 个文件；归档旧网页资源 $archived 个。"
exit 0
