param([Parameter(Mandatory=$true)][ValidatePattern('^Local\\IdeaReel-[a-f0-9]{32}$')][string]$Name)
$ErrorActionPreference = 'Stop'
$mutex = New-Object System.Threading.Mutex($false, $Name)
$owned = $false
try {
 try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
 if (-not $owned) { [Console]::WriteLine('BUSY'); exit 2 }
 [Console]::WriteLine('READY')
 [Console]::Out.Flush()
 [void][Console]::In.ReadToEnd()
} finally {
 if ($owned) { $mutex.ReleaseMutex() }
 $mutex.Dispose()
}
