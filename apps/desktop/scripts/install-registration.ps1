<# Add the installed dsh command directory to the current user's PATH. #>
param(
    [Parameter(Mandatory)][string]$Directory,
    [string]$EnvironmentKey = 'Environment',
    [string]$OwnerKey = 'Software\DeepSeekHarness\Command',
    [string]$MutexName = 'default'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'command-path.ps1')
try {
    if (-not (Test-Path -LiteralPath (Join-Path $Directory 'dsh.cmd') -PathType Leaf)) { exit 0 }
    if (-not $MutexName -or $MutexName -eq 'default') {
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $MutexName = 'Global\DeepSeekHarness.Command.' + $sid
    }
    $machine = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment')
    try {
        $machinePath = [string]$machine.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    } finally {
        $machine.Dispose()
    }
    $options = @{ EnvironmentKey=$EnvironmentKey; OwnerKey=$OwnerKey; MachinePath=$machinePath; MutexName=$MutexName }
    $state = Invoke-DshCommandPath -Request @{ operation='inspect'; directory=$Directory } @options
    if (-not ($state.managed -and $state.available)) {
        [void](Invoke-DshCommandPath -Request @{ operation='install'; directory=$Directory; expected=$state.fingerprint } @options)
        Send-DshCommandEnvironmentChange
    }
} catch {
    Write-Output $_.Exception.Message
    exit 1
}
