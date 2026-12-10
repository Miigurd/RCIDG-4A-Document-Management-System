#Requires -RunAsAdministrator
param(
    [Parameter(Mandatory = $true)]
    [string]$Address,
    [ValidateRange(1, 65535)]
    [int]$Port = 5000
)

$ErrorActionPreference = 'Stop'
$parsed = [System.Net.IPAddress]::Parse($Address)
if ($parsed.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or
    $parsed.IPAddressToString -ne $Address -or $Address -match '^(0\.|127\.|169\.254\.)') {
    throw 'Enter the managed ZeroTier IPv4 address of the server.'
}
$adapter = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Address |
    Where-Object { $_.InterfaceAlias -like 'ZeroTier*' } |
    Select-Object -First 1
if (-not $adapter) {
    throw 'The address is not assigned to a local ZeroTier interface.'
}

$ruleName = 'DMS-ZeroTier-HTTPS'
$rule = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
if ($rule) {
    Set-NetFirewallRule -Name $ruleName -Enabled True -Direction Inbound -Action Allow -Profile Any -InterfaceAlias $adapter.InterfaceAlias -LocalAddress $Address -Protocol TCP -LocalPort $Port
} else {
    New-NetFirewallRule -Name $ruleName -DisplayName 'DMS HTTPS over ZeroTier' -Direction Inbound -Action Allow -Profile Any -InterfaceAlias $adapter.InterfaceAlias -LocalAddress $Address -Protocol TCP -LocalPort $Port | Out-Null
}

# Retire the broad rule installed by the previous launcher.
Get-NetFirewallRule -DisplayName 'DMS ZeroTier Access' -ErrorAction SilentlyContinue |
    Disable-NetFirewallRule
Write-Output "Allowed TCP port $Port on $($adapter.InterfaceAlias) at $Address."
