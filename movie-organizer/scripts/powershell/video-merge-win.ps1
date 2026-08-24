<#
.SYNOPSIS
    视频分段合并工具 — 选择目录，自动检测并合并分段视频
.DESCRIPTION
    扫描用户选择的目录（含子文件夹），自动识别 CD1/CD2、Part1/Part2、_01/_02 等
    分段视频，调用 ffmpeg 无损合并。支持 mp4 / mkv / avi / wmv / mov / ts 格式。
    需要 ffmpeg 在 PATH 中或放在脚本同目录下。
#>

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# ─── 全局设置 ─────────────────────────────────────────────────
$script:ffmpeg = ""     # 由 Find-ffmpeg 填充
$script:MERGED_LOG = @()

# ─── 找 ffmpeg ────────────────────────────────────────────────
function Find-ffmpeg {
    $candidates = @(
        "ffmpeg.exe"
        ".\ffmpeg.exe"
        "$PSScriptRoot\ffmpeg.exe"
        "${env:LOCALAPPDATA}\ffmpeg\ffmpeg.exe"
        "${env:ProgramFiles}\ffmpeg\bin\ffmpeg.exe"
    )
    foreach ($exe in $candidates) {
        if (Test-Path $exe) { return (Resolve-Path $exe).Path }
    }
    # 试试 PATH
    try { $null = Get-Command "ffmpeg.exe" -ErrorAction Stop; return "ffmpeg.exe" }
    catch { return $null }
}

# ─── 选择目录对话框 ────────────────────────────────────────────
function Select-InputFolder {
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = "选择要扫描的视频文件夹（含子文件夹）"
    # UseDescriptionForTitle 仅存在于较新的 .NET Framework (4.6+)，旧版本不存在，
    # 这里容错处理：支持则把说明文字显示为标题，不支持则忽略。
    try { $dlg.UseDescriptionForTitle = $true } catch { }
    if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        return $dlg.SelectedPath
    }
    return $null
}

# ─── 解析分段模式 ──────────────────────────────────────────────
function Get-PartInfo {
    param([string]$Name)
    # 模式: CD1/CD2, Part1/Part2, pt1/pt2, _01/_02, -01/-02, disk1/disk2, d1/d2
    $patterns = @(
        '(?i)^(.+?)[._ -]*(?:cd|part|pt|disk|d|disc)[._ -]*(\d+)(.*)$',
        '(?i)^(.+?)[._ -]*(\d+)[._ -]*(?:of|/)[._ -]*\d+(.*)$',
        '(?i)^(.+?)[._ -]*_(\d+)(.*)$',
        '(?i)^(.+?)[._ -]*-(\d+)(.*)$'
    )
    foreach ($pat in $patterns) {
        $m = [regex]::Match($Name, $pat)
        if ($m.Success) {
            $base = $m.Groups[1].Value.TrimEnd(' ','.','-','_')
            $num  = [int]$m.Groups[2].Value
            $ext  = [System.IO.Path]::GetExtension($Name)
            return @{ Base=$base; Part=$num; Ext=$ext }
        }
    }
    return $null
}

# ─── 检测容器格式 ──────────────────────────────────────────────
function Get-ContainerExt {
    param([string[]]$Files)
    $isWMV = $Files | Where-Object { $_ -like '*.wmv' }
    $isAVI = $Files | Where-Object { $_ -like '*.avi' }
    if ($isWMV) { return ".mkv" }          # WMV 必须用 MKV
    if ($isAVI) { return ".mkv" }          # AVI 也转 MKV 更安全
    return ".mp4"                           # 默认 MP4
}

# ─── 检测编码是否一致 ───────────────────────────────────────────
function Test-CodecMatch {
    param([string]$File)
    # 局部重置 ErrorActionPreference：
    # ffmpeg 会把所有信息（含版本横幅）写到 stderr，主脚本设置了 Stop，
    # 若直接 2>&1 会抛 NativeCommandError 导致整个脚本中止（曾报错“ffmpeg version ...”）。
    $oldEAP = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        # -hide_banner 去掉版本横幅；-map 0:v:0 -map 0:a:0 -t 0 -f null -
        # 只探测流信息、不实际解码整段视频，速度快得多
        $json = & $script:ffmpeg -hide_banner -i "`"$File`"" -map 0:v:0 -map 0:a:0 -t 0 -f null - 2>&1 | Out-String
    }
    finally {
        $ErrorActionPreference = $oldEAP
    }
    # 提取 video / audio 编码名（不限定流索引，兼容音频在前的文件）
    $vc = ""
    $ac = ""
    if ($json -match '(?m)^\s*Stream #0:\d+.*?\bVideo:\s*([^,\s]+)') { $vc = $matches[1] }
    if ($json -match '(?m)^\s*Stream #0:\d+.*?\bAudio:\s*([^,\s]+)') { $ac = $matches[1] }
    return @{ Video=$vc; Audio=$ac }
}

# ─── 合并一组文件 ──────────────────────────────────────────────
function Merge-VideoParts {
    param(
        [string]$BaseName,
        [string[]]$PartFiles,
        [string]$OutputDir
    )

    $count = $PartFiles.Count
    $ext = Get-ContainerExt $PartFiles
    $outName = "$BaseName$ext"
    $outPath = Join-Path $OutputDir $outName

    if (Test-Path $outPath) {
        $r = [System.Windows.Forms.MessageBox]::Show(
            "合并文件已存在:`n$outPath`n`n覆盖吗？",
            "文件已存在", [System.Windows.Forms.MessageBoxButtons]::YesNo,
            [System.Windows.Forms.MessageBoxIcon]::Warning)
        if ($r -eq [System.Windows.Forms.DialogResult]::No) { return }
    }

    Write-Host "  合并 $count 个分段 → $outName" -ForegroundColor Cyan

    # 检测编码一致性
    $firstInfo = Test-CodecMatch $PartFiles[0]
    $compatible = $true
    foreach ($f in $PartFiles) {
        $info = Test-CodecMatch $f
        if ($info.Video -ne $firstInfo.Video -or $info.Audio -ne $firstInfo.Audio) {
            $compatible = $false
            break
        }
    }

    # ── 临时文件列表 ──
    $listFile = [System.IO.Path]::GetTempFileName().Replace(".tmp", ".txt")
    try {
        if ($compatible) {
            # ── 无损直拼 ──
            $PartFiles | ForEach-Object { Add-Content $listFile "file '$_'" }

            $arg = "-f concat -safe 0 -i `"$listFile`" -c copy -y `"$outPath`""
            Write-Host "  编码一致 → 无损直拼 (-c copy)" -ForegroundColor Gray
        } else {
            # ── 重编码合并 ──
            $filterParts = @()
            $i = 0
            foreach ($f in $PartFiles) {
                $filterParts += "[${i}:v][${i}:a]"
                $i++
            }
            $filterStr = "$($filterParts -join '')concat=n=${count}:v=1:a=1[outv][outa]"
            $inputArgs = ($PartFiles | ForEach-Object { "-i `"$_`"" }) -join " "

            $arg = "$inputArgs -filter_complex `"$filterStr`" -map `"[outv]`" -map `"[outa]`" -c:v libx264 -crf 18 -preset medium -c:a aac -b:a 128k -y `"$outPath`""
            Write-Host "  编码不一致 → 重编码合并 (H.264 + AAC, CRF 18)" -ForegroundColor Yellow
        }

        Write-Host "  运行 ffmpeg ..." -ForegroundColor DarkGray
        $proc = Start-Process -FilePath $script:ffmpeg -ArgumentList $arg -NoNewWindow -Wait -PassThru

        if ($proc.ExitCode -eq 0 -and (Test-Path $outPath)) {
            Write-Host "  ✅ 合并成功: $outName" -ForegroundColor Green
            $script:MERGED_LOG += "✅ $outName ← $count 个分段"

            # 删除原始分段
            foreach ($f in $PartFiles) {
                Remove-Item -Path $f -Force
                Write-Host "    已删除原始文件: $(Split-Path $f -Leaf)" -ForegroundColor DarkGray
            }
            return $true
        } else {
            Write-Host "  ❌ 合并失败 (exit code: $($proc.ExitCode))" -ForegroundColor Red
            $script:MERGED_LOG += "❌ $outName ← 失败"
            return $false
        }
    }
    finally {
        if (Test-Path $listFile) { Remove-Item $listFile -Force }
    }
}

# ─── 扫描并合并 ────────────────────────────────────────────────
function Invoke-MergeScan {
    param([string]$RootDir)

    Write-Host "`n🔍 扫描目录: $RootDir" -ForegroundColor Magenta
    Write-Host "  包含子文件夹..."

    # 收集所有视频文件
    $videoExts = @("*.mp4", "*.mkv", "*.avi", "*.wmv", "*.mov", "*.m4v", "*.ts")
    $allFiles = @()
    foreach ($ext in $videoExts) {
        $allFiles += Get-ChildItem -Path $RootDir -Filter $ext -Recurse -File
    }

    if ($allFiles.Count -eq 0) {
        Write-Host "  ⚠️ 未找到视频文件" -ForegroundColor Yellow
        return
    }
    Write-Host "  找到 $($allFiles.Count) 个视频文件" -ForegroundColor Gray

    # 按所在目录分组，再按基础名分组
    $dirs = $allFiles | Group-Object DirectoryName
    $totalMerged = 0

    foreach ($dir in $dirs) {
        $folderPath = $dir.Name
        $files = $dir.Group

        # 提取分段信息（按基础名分组）
        $parts = @{}
        foreach ($f in $files) {
            $info = Get-PartInfo $f.Name
            if ($info) {
                $key = $info.Base.ToLower()
                # 用 List 收集，避免 @() + @{} 在个别环境中被当作哈希表合并、丢失分段
                if (-not $parts.ContainsKey($key)) { $parts[$key] = [System.Collections.Generic.List[object]]::new() }
                $parts[$key].Add([pscustomobject]@{
                    File = $f.FullName
                    Name = $f.Name
                    Part = $info.Part
                    Ext  = $info.Ext
                })
            }
        }

        if ($parts.Count -eq 0) {
            Write-Host "  📁 $(Split-Path $folderPath -Leaf): 未发现分段视频" -ForegroundColor DarkGray
            continue
        }

        $folderLabel = Split-Path $folderPath -Leaf
        Write-Host "`n📁 文件夹: $folderLabel" -ForegroundColor Yellow

        foreach ($entry in $parts.GetEnumerator()) {
            # 显式按分段序号排序（Part 为数字，Name 作为同序号时的稳定次序）
            $group = $entry.Value | Sort-Object -Property Part, Name
            if ($group.Count -ge 2) {
                Write-Host "  ➜ 发现分段: $($entry.Key) ($($group.Count) 部分)" -ForegroundColor White
                $partFiles = @($group | ForEach-Object { $_.File })
                $mergeOrder = ($group | ForEach-Object { $_.Name }) -join " → "
                Write-Host "    └ 合并顺序: $mergeOrder" -ForegroundColor DarkGray
                $ok = Merge-VideoParts -BaseName $entry.Key -PartFiles $partFiles -OutputDir $folderPath
                if ($ok) { $totalMerged++ }
            } else {
                Write-Host "  ➜ 单文件（无需合并）: $($entry.Key)" -ForegroundColor DarkGray
            }
        }
    }

    return $totalMerged
}

# ─── 主程序 ────────────────────────────────────────────────────
try {
    $ErrorActionPreference = "Stop"

    # ⚠️ 执行策略检查
    $execPolicy = Get-ExecutionPolicy -Scope CurrentUser -ErrorAction SilentlyContinue
    if ($execPolicy -eq "Restricted" -or $execPolicy -eq "Undefined") {
        Write-Host "⚠️ PowerShell 执行策略限制脚本运行。" -ForegroundColor Yellow
        Write-Host "   请以管理员身份运行一次以下命令解除限制：" -ForegroundColor Yellow
        Write-Host "   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned" -ForegroundColor White
        Write-Host "`n   或右键脚本 → 属性 → 勾选「解除锁定」→ 确定" -ForegroundColor Yellow
    }

    Clear-Host
    Write-Host @"

  ╔══════════════════════════════════════════════╗
  ║        🎬 视频分段合并工具 v1.1              ║
  ║   合并 CD1+CD2 / Part1+Part2 / _01+_02 等   ║
  ╚══════════════════════════════════════════════╝

"@ -ForegroundColor Cyan

    # 找 ffmpeg
    $script:ffmpeg = Find-ffmpeg
    if (-not $script:ffmpeg) {
        throw "未找到 ffmpeg.exe！`n请将 ffmpeg.exe 放在脚本同目录，或添加到系统 PATH。`n下载地址: https://ffmpeg.org/download.html"
    }
    Write-Host "✅ 找到 ffmpeg: $script:ffmpeg" -ForegroundColor Green

    # 选择目录
    $folder = Select-InputFolder
    if (-not $folder) {
        throw "已取消选择。"
    }

    # 执行扫描合并
    $count = Invoke-MergeScan -RootDir $folder

    # 汇总
    Write-Host "`n" -NoNewline
    Write-Host ("═" * 55) -ForegroundColor Cyan
    Write-Host "📋 汇总" -ForegroundColor Cyan
    if ($MERGED_LOG.Count -gt 0) {
        foreach ($line in $MERGED_LOG) { Write-Host "  $line" }
        Write-Host "`n✅ 共完成 $count 组合并" -ForegroundColor Green
    } else {
        Write-Host "  没有需要合并的分段视频。" -ForegroundColor Gray
    }
}
catch {
    Write-Host "`n❌ $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    Write-Host "`n操作完成。按 Enter 退出..."
    $null = Read-Host
}
