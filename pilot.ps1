# Forward all arguments without changing the session's proxy or execution policy.
& node (Join-Path $PSScriptRoot 'pilot.mjs') @args
exit $LASTEXITCODE
