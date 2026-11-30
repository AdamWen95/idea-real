$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
switch ($payload.action) {
 'protect' {
  Add-Type -AssemblyName System.Security
  $bytes = [Text.Encoding]::UTF8.GetBytes($payload.value)
  $encrypted = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Console]::Write([Convert]::ToBase64String($encrypted))
 }
 'unprotect' {
  Add-Type -AssemblyName System.Security
  $bytes = [Convert]::FromBase64String($payload.value)
  $plain = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Console]::Write([Text.Encoding]::UTF8.GetString($plain))
 }
 'voices' {
  Add-Type -AssemblyName System.Speech
  $speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
  try {
   $voices = @($speaker.GetInstalledVoices() | Where-Object Enabled | ForEach-Object { @{ name=$_.VoiceInfo.Name; culture=$_.VoiceInfo.Culture.Name } })
   [Console]::Write((ConvertTo-Json -InputObject $voices -Compress))
  } finally { $speaker.Dispose() }
 }
 'speak' {
  Add-Type -AssemblyName System.Speech
  $speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
  try {
   $speaker.SelectVoice($payload.voice)
   $speaker.Rate = [int]$payload.rate
   $speaker.SetOutputToWaveFile($payload.target)
   $speaker.Speak([string]$payload.text)
   $speaker.SetOutputToNull()
  } finally { $speaker.Dispose() }
 }
 default { throw 'Unsupported helper action' }
}
