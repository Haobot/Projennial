<#
restart-dsh-web.ps1 —— 重启 dsh web，让 dsh 插件（ProjectMonitor 等）的代码改动生效

为什么需要它：
  dsh 插件的 Node 代码在 dsh 进程启动时 require 进内存，**改了插件必须重启 dsh**。
  而在 dsh 自己托管的终端里执行重启，会把「执行重启的那个 shell」一起杀掉，
  所以请**在 dsh 之外的普通 PowerShell 窗口**里跑这个脚本。

它做什么：
  1. 找出监听目标端口的进程（默认 3080），打印命令行让你确认没杀错（不是 dsh 就拒动）；
  2. 停止它，并等它真正退出、端口释放；
  3. 用 node 直接拉起 dsh（与手动启动方式一致），日志写到 %TEMP%\dsh-web-restart.log；
  4. 轮询等端口恢复，再查 /pm/info，把结果直接打出来。

用法（本机只有 Windows PowerShell 5.1，用 powershell 而不是 pwsh）：
  powershell -ExecutionPolicy Bypass -File tools\restart-dsh-web.ps1
  powershell -ExecutionPolicy Bypass -File tools\restart-dsh-web.ps1 -DryRun     # 只看计划，不动进程
  powershell -ExecutionPolicy Bypass -File tools\restart-dsh-web.ps1 -NoOpen     # 不自动开浏览器
  powershell -ExecutionPolicy Bypass -File tools\restart-dsh-web.ps1 -Port 3099

退出码：0 成功 / 1 重启后端口没起来 / 2 参数或环境有问题
#>
[CmdletBinding()]
param(
  [int]$Port = 3080,
  [string]$Profile = 'web',
  [switch]$NoOpen,
  [switch]$DryRun,
  [int]$TimeoutSec = 60
)

$ErrorActionPreference = 'Stop'
function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }

Say "== 重启 dsh web（profile=$Profile, port=$Port）==" Cyan

# ---- 0. 定位 dsh 入口（node 直跑 bin.js，和手动启动方式一致）----
$cmdInfo = Get-Command dsh -ErrorAction SilentlyContinue
$dshBin = $null
if ($cmdInfo) {
  $cand = Join-Path (Split-Path $cmdInfo.Source -Parent) 'node_modules\@deepseek-ai\dsh\lib\bin.js'
  if (Test-Path $cand) { $dshBin = $cand }
}
if (-not $dshBin) {
  Say '找不到 dsh 的安装位置（没在 PATH 里，或目录结构变了）。' Red
  Say '请确认 npm 全局目录下有 node_modules\@deepseek-ai\dsh\lib\bin.js。' Red
  exit 2
}
Say "dsh 入口：$dshBin"

# ---- 1. 找到监听者 ----
$conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($conn) {
  $oldProc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
  Say "当前监听 PID $($conn.OwningProcess)："
  Say "  $($oldProc.CommandLine)"
  if ($oldProc.CommandLine -notmatch 'dsh') {
    Say "这个进程命令行里没有 dsh，拒绝动它 —— 端口可能被别的程序占了。" Red
    Say "请手动确认，或换 -Port 指定另一个端口。" Red
    exit 2
  }
} else {
  Say "端口 $Port 上没有监听进程 —— dsh web 似乎没在跑，直接启动即可。" Yellow
}

# 注意别写成 `--profile web web`：`web` 会被当成传给 profile 的位置参数。
# `dsh --profile web --port N` 才是官方示例里的形式。
$argList = @($dshBin, '--profile', $Profile, '--port', "$Port")
if ($NoOpen) { $argList += '--no-open' }

if ($DryRun) {
  Say ''
  Say '[DryRun] 将要执行：' Cyan
  if ($conn) { Say "  Stop-Process -Id $($conn.OwningProcess) -Force" }
  Say "  Start-Process node -ArgumentList $($argList -join ' ')"
  Say "  然后轮询 http://127.0.0.1:$Port/ 与 /pm/info，最多等 $TimeoutSec 秒"
  exit 0
}

# ---- 2. 停 ----
if ($conn) {
  $oldPid = $conn.OwningProcess
  Say "停止 PID $oldPid ..." Yellow
  Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
  $waited = 0
  while ($waited -lt 20000) {
    if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 300; $waited += 300
  }
  if (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) {
    Say "PID $oldPid 没能在 20 秒内退出，请手动结束它再重跑本脚本。" Red
    exit 2
  }
  Say '已停止。' Green
  Start-Sleep -Milliseconds 800   # 等端口真正释放
}

# ---- 3. 起 ----
$log = Join-Path $env:TEMP 'dsh-web-restart.log'
Say "启动：node $($argList -join ' ')" Cyan
Say "  日志：$log"
Start-Process -FilePath 'node' -ArgumentList $argList -WindowStyle Hidden `
  -RedirectStandardOutput $log -RedirectStandardError "$log.err" | Out-Null

# ---- 4. 等恢复并自检 ----
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$up = $false
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 700
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $up = $true; break }
  } catch { }
}

if (-not $up) {
  Say "重启后 $TimeoutSec 秒内端口 $Port 仍未响应。" Red
  Say "看日志：$log  与  $log.err" Red
  exit 1
}
Say "GUI 已恢复：http://127.0.0.1:$Port/" Green

try {
  $info = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/pm/info" -UseBasicParsing -TimeoutSec 5
  $j = $info.Content | ConvertFrom-Json
  if ($j -and ($j.PSObject.Properties.Name -contains 'phase')) {
    Say "插件已加载：phase=$($j.phase) healthy=$($j.healthy) version=$($j.version)" Green
    Say "  内嵌服务：$($j.url)"
    Say "  数据目录：$($j.baseDir)"
    Say ''
    Say "现在刷新浏览器里的 /pm/ —— 顶栏应出现「在新标签页打开」。" Cyan
  } else {
    Say "/pm/info 没有 phase 字段，插件可能还是旧版或没装。" Yellow
    Say "确认：dsh plugin --profile $Profile list"
  }
} catch {
  Say "端口起来了，但 /pm/info 打不通：$($_.Exception.Message)" Yellow
  Say "没装该插件属正常；装了的话看 $log" Yellow
}

exit 0
