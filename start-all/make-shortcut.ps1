# Puts a shortcut on the desktop that runs start-all.mjs with your list. A shortcut that is already there is left alone.
param([Parameter(Mandatory)][string]$List, [string]$Name = 'Start All', [string]$Icon)
$ErrorActionPreference = 'Stop'
$list = (Resolve-Path $List).ProviderPath
$to = Join-Path ([Environment]::GetFolderPath('Desktop')) "$Name.lnk"
if (Test-Path $to) { "Already there: $to"; exit 0 }
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($to)
$s.TargetPath = (Get-Command node.exe).Source
$s.Arguments = '"{0}" "{1}"' -f (Join-Path $PSScriptRoot 'start-all.mjs'), $list
$s.WorkingDirectory = Split-Path $list
$s.Description = 'Start and open all the apps in the list'
if ($Icon) { $s.IconLocation = (Resolve-Path $Icon).ProviderPath + ',0' }
$s.Save()
"Made: $to"
