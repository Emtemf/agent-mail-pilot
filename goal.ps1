[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]*$')] [string]$Agent,
  [Parameter(Mandatory)] [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]*$')] [string]$Peer,
  [Parameter(Mandatory)] [ValidateLength(1, 12000)] [string]$Objective,
  [string]$Backend = 'git+https://github.com/Emtemf/agent-mail-pilot.git',
  [string]$Proxy
)
$ErrorActionPreference = 'Stop'
if ($Agent -eq $Peer) { throw 'Agent and peer must be different mailbox names.' }
if ($Proxy) {
  $env:http_proxy = $Proxy
  $env:https_proxy = $Proxy
  $env:GIT_SSL_BACKEND = 'openssl'
}
$env:AGENTCOMM_AGENT = $Agent
$env:AGENTCOMM_ALLOWED_PEERS = $Peer
$env:AGENTCOMM_NO_AUTO_HOOKS = '1'
$listener = Join-Path $PSScriptRoot 'mail-listener.mjs'
& node $listener goal $Agent $Peer $Objective
if ($LASTEXITCODE -ne 0) { throw 'Goal submission failed.' }
