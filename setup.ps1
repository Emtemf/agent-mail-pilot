[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string]$Workspace,
  [Parameter(Mandatory)] [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]*$')] [string]$Agent,
  [ValidateSet('codex','claude','omp')] [string]$Runner = 'codex',
  [Parameter(Mandatory)] [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]*$')] [string[]]$Peers,
  [string]$Backend = 'git+https://github.com/Emtemf/agent-mail-pilot.git',
  [string]$RunnerBin,
  [string]$OmpCli,
  [string]$Proxy,
  [switch]$AllowWrite,
  [switch]$Start
)
$ErrorActionPreference = 'Stop'

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Missing '$Name'. Install it, then run this script again."
  }
}

Require-Command node
Require-Command git

if ($Proxy) {
  $env:http_proxy = $Proxy
  $env:https_proxy = $Proxy
  $env:GIT_SSL_BACKEND = 'openssl'
}

# Keep Git Credential Manager and the user's normal Git config intact.
Remove-Item Env:GIT_CONFIG_SYSTEM -ErrorAction SilentlyContinue
foreach ($name in 'GIT_CONFIG_COUNT','GIT_CONFIG_KEY_0','GIT_CONFIG_VALUE_0','GIT_CONFIG_KEY_1','GIT_CONFIG_VALUE_1','GIT_CONFIG_KEY_2','GIT_CONFIG_VALUE_2') {
  Remove-Item "Env:$name" -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) {
  throw "Workspace does not exist: $Workspace"
}
if ($Peers -contains $Agent) {
  throw 'Peers must not include your own mailbox.'
}
if ($Runner -eq 'omp') {
  if (-not $OmpCli -or -not (Test-Path -LiteralPath $OmpCli -PathType Leaf)) {
    throw 'Set -OmpCli to the installed Oh My Pi dist\cli.js.'
  }
  $env:AGENTCOMM_OMP_CLI = (Resolve-Path -LiteralPath $OmpCli).Path
}

Write-Host 'Checking GitHub access...'
$checkBackend = $Backend -replace '^git\+', ''
& git ls-remote -- $checkBackend 'refs/heads/main' | Out-Host
if ($LASTEXITCODE -ne 0) { throw "GitHub access failed. Check repository permission and proxy/TLS settings." }

Write-Host 'Installing agentcomm 0.21.1...'
& npm install --global '@yonidavidson/agentcomm@0.21.1'
if ($LASTEXITCODE -ne 0) { throw 'agentcomm installation failed.' }

$env:AGENTCOMM_BACKEND = $Backend
$env:AGENTCOMM_AGENT = $Agent
$env:AGENTCOMM_RUNNER = $Runner
$env:AGENTCOMM_ALLOWED_PEERS = $Peers -join ','
$env:AGENTCOMM_WORKSPACE = (Resolve-Path -LiteralPath $Workspace).Path
$env:AGENTCOMM_ALLOW_WRITE = if ($AllowWrite) { '1' } else { '0' }
if ($RunnerBin) { $env:AGENTCOMM_RUNNER_BIN = $RunnerBin } else { Remove-Item Env:AGENTCOMM_RUNNER_BIN -ErrorAction SilentlyContinue }

Write-Host "Configured: agent=$Agent runner=$Runner workspace=$($env:AGENTCOMM_WORKSPACE) peers=$($env:AGENTCOMM_ALLOWED_PEERS) write=$($env:AGENTCOMM_ALLOW_WRITE)"
if ($RunnerBin) { Write-Host "Runner binary: $RunnerBin" }
if (-not $Start) {
  Write-Host 'Configuration check passed. Re-run with -Start to launch the listener.'
  exit 0
}

$listener = Join-Path $PSScriptRoot 'mail-listener.mjs'
& node $listener
exit $LASTEXITCODE
