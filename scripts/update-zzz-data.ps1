<#
.SYNOPSIS
  Fetches live & upcoming ZZZ Deadly Assault boss HP data from static.nanoka.cc,
  merges new cycles into data/powercreep-data.json (without touching your Google Sheets),
  and regenerates data/powercreep-data.js for zero-build static/file:// usage.

.EXAMPLE
  pwsh ./scripts/update-zzz-data.ps1
  pwsh ./scripts/update-zzz-data.ps1 -DryRun
  pwsh ./scripts/update-zzz-data.ps1 -SeasonIds 690511,690521,690531,690541
  pwsh ./scripts/update-zzz-data.ps1 -RegenerateJsOnly
#>
[CmdletBinding()]
param(
  [string]$Version = "",
  [int[]]$SeasonIds = @(),
  [int]$StartSeasonId = 690511,
  [int]$MaxProbeAhead = 12,
  [switch]$IncludeBeta,
  [switch]$DryRun,
  [switch]$RegenerateJsOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RootDir  = Split-Path -Parent $PSScriptRoot
$JsonPath = Join-Path $RootDir "data/powercreep-data.json"
$JsPath   = Join-Path $RootDir "data/powercreep-data.js"

if (-not (Test-Path $JsonPath)) {
  throw "Could not find $JsonPath"
}

$data = Get-Content -Path $JsonPath -Raw -Encoding UTF8 | ConvertFrom-Json

function Write-DataJs {
  param([string]$JsonText, [string]$OutFile)
  $jsContent = "// Auto-generated from data/powercreep-data.json so index.html works over file:// as well as HTTP.`nwindow.__POWERCREEP_DATA__ = $JsonText;`n"
  Set-Content -Path $OutFile -Value $jsContent -Encoding UTF8
}

if ($RegenerateJsOnly) {
  $raw = Get-Content -Path $JsonPath -Raw -Encoding UTF8
  Write-DataJs -JsonText $raw.Trim() -OutFile $JsPath
  Write-Host "[OK] Regenerated $JsPath from $JsonPath" -ForegroundColor Green
  exit 0
}

function Normalize-BossName {
  param([string]$RawName)
  $clean = $RawName.Trim()
  $map = @{
    "Autonomous Assault Unit - Typhon Destroyer" = "Typhon"
    "Typhon Destroyer"                           = "Typhon"
    "Phaethon of the Scorched Horizon"           = "Phaethon Scorched Horizon"
    "Etheric Other - Truvia"                     = "Etheric Other Truvia"
    "Newborn Chain - Nameless Kelim"             = "Newborn Chain"
    "Girtablullu - Stagnant Aberrant"            = "Girtablullu 2: Stagnant Aberrant"
    "Dead End Butcher"                           = "DEB"
    "Notorious - Dead End Butcher"               = "Notorious DEB"
    "Unknown Corruption Complex"                 = "UCC"
    "Notorious - Pompey"                         = "Notorious Pompey"
    "Sacrifice - Bringer"                        = "Bringer"
    "Notorious - Marionette"                     = "Marionette"
    "Primordial Nightmare"                       = "Creator"
    "Discordant Solo"                            = "Vesper"
  }
  foreach ($key in $map.Keys) {
    if ($clean -ieq $key -or $clean -like "*$key*") {
      return $map[$key]
    }
  }
  return $clean
}

function Get-BossAdjustMultiplier {
  param($BossAdjust, [int]$StartKey, [int]$EndKey, [double]$Fallback)
  if (-not $BossAdjust) { return $Fallback }
  $sum = 0.0
  $count = 0
  for ($k = $StartKey; $k -le $EndKey; $k++) {
    $prop = $BossAdjust.PSObject.Properties["$k"]
    if ($prop -and $prop.Value.hp) {
      $sum += ([double]$prop.Value.hp / 10000.0)
      $count++
    }
  }
  if ($count -gt 0) { return [math]::Round($sum, 4) }
  return $Fallback
}

Write-Host "Fetching manifest from https://static.nanoka.cc/manifest.json ..." -ForegroundColor Cyan
$manifest = Invoke-RestMethod -Uri "https://static.nanoka.cc/manifest.json" -TimeoutSec 20
$livePatch = if ($manifest.zzz.live) { [string]$manifest.zzz.live } else { $data.meta.latestPatch }
$resolvedVersion = if ($Version) {
  $Version
} elseif ($IncludeBeta) {
  $manifest.zzz.latest
} else {
  $livePatch
}
$targetPatchLabel = if ($IncludeBeta -and $resolvedVersion -match '^(\d+\.\d+)') { $Matches[1] } else { $livePatch }

Write-Host "Resolved nanoka version: $resolvedVersion (live: $livePatch, target patch label: $targetPatchLabel)" -ForegroundColor Gray

# Build list of season IDs to fetch (increments by 10: 690511, 690521, 690531...)
$probeIds = if ($SeasonIds.Count -gt 0) {
  $SeasonIds
} else {
  $existingMax = $StartSeasonId
  foreach ($b in $data.zzzBosses) {
    foreach ($a in $b.appearances) {
      if ($a.PSObject.Properties["seasonId"] -and [int]$a.seasonId -gt $existingMax) {
        $existingMax = [int]$a.seasonId
      }
    }
  }
  $list = @()
  for ($i = -2; $i -le $MaxProbeAhead; $i++) {
    $candidate = $existingMax + ($i * 10)
    if ($candidate -ge 690011) { $list += $candidate }
  }
  $list | Sort-Object -Unique
}

$addedCount = 0
$hardSnapshots = @{}
foreach ($h in $data.hardModeSnapshots) {
  $hardSnapshots["$($h.seasonId)"] = $h
}

foreach ($sid in $probeIds) {
  $url = "https://static.nanoka.cc/zzz/$([uri]::EscapeDataString($resolvedVersion))/en/boss/$sid.json"
  try {
    $season = Invoke-RestMethod -Uri $url -TimeoutSec 15 -ErrorAction Stop
  } catch {
    continue
  }

  $normalMult = Get-BossAdjustMultiplier -BossAdjust $season.boss_adjust -StartKey 1001 -EndKey 1029 -Fallback 8.74
  $hardMult   = Get-BossAdjustMultiplier -BossAdjust $season.boss_adjust -StartKey 1301 -EndKey 1324 -Fallback 15.80

  # Attempt to infer cycle date from season metadata if available; fall back to today
  $cycleDate = (Get-Date).ToString("yyyy-MM-dd")
  if ($season.PSObject.Properties["open_time"] -and $season.open_time) {
    try { $cycleDate = ([DateTimeOffset]::FromUnixTimeSeconds([long]$season.open_time)).UtcDateTime.ToString("yyyy-MM-dd") } catch {}
  }

  foreach ($mode in $season.modes) {
    $isHard = ([int]$mode.zone_type -eq 1002)
    if (-not $mode.zone) { continue }

    foreach ($zoneProp in $mode.zone.PSObject.Properties) {
      $zone = $zoneProp.Value
      if (-not $zone.layer_room) { continue }

      foreach ($roomProp in $zone.layer_room.PSObject.Properties) {
        $room = $roomProp.Value
        if (-not $room.monster_list) { continue }

        foreach ($mobProp in $room.monster_list.PSObject.Properties) {
          $mob = $mobProp.Value
          if (-not $mob.PSObject.Properties["stats"] -or -not $mob.stats -or -not $mob.stats.PSObject.Properties["hp"] -or -not $mob.stats.hp) { continue }

          $baseHp = [double]$mob.stats.hp
          $rawName = if ($mob.PSObject.Properties["name"] -and $mob.name) {
            [string]$mob.name
          } elseif ($zone.PSObject.Properties["name"] -and $zone.name) {
            [string]$zone.name
          } else {
            "Boss $sid"
          }
          if (-not $IncludeBeta -and $rawName -match '^(BriefName_|OfficialName_)') { continue }

          if ($isHard) {
            $hardTotal = [math]::Round($baseHp * $hardMult)
            $weaknessVal = if ($zone.PSObject.Properties["monster_weakness"] -and $zone.monster_weakness) {
              ($zone.monster_weakness -join "/")
            } else {
              "TBD"
            }
            $hardSnapshots["$sid"] = [ordered]@{
              seasonId = $sid
              period   = "$cycleDate (Season $sid)"
              bossName = $rawName
              baseHp   = [math]::Round($baseHp, 2)
              totalHp  = [long]$hardTotal
              weakness = $weaknessVal
            }
          } else {
            $normName = Normalize-BossName $rawName
            $totalHp  = [long][math]::Round($baseHp * $normalMult)

            $bossObj = $data.zzzBosses | Where-Object {
              $_.name -ieq $normName -or ($_.PSObject.Properties["aliases"] -and $_.aliases -contains $rawName)
            } | Select-Object -First 1

            if (-not $bossObj) {
              $slug = ($normName.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
              $bossObj = [PSCustomObject]@{
                id          = $slug
                name        = $normName
                era         = "3.x"
                initialDate = $cycleDate
                initialHp   = $totalHp
                appearances = @()
              }
              $data.zzzBosses += $bossObj
            }

            $alreadyExists = $bossObj.appearances | Where-Object {
              ($_.PSObject.Properties["seasonId"] -and [int]$_.seasonId -eq $sid) -or
              ($_.date -eq $cycleDate -and [long]$_.hp -eq $totalHp)
            }

            if (-not $alreadyExists) {
              $newApp = [PSCustomObject]@{
                date     = $cycleDate
                hp       = $totalHp
                patch    = $targetPatchLabel
                seasonId = $sid
              }
              $bossObj.appearances = @($bossObj.appearances + $newApp | Sort-Object date)
              $bossObj.initialDate = $bossObj.appearances[0].date
              $bossObj.initialHp   = $bossObj.appearances[0].hp
              $addedCount++
              Write-Host "  [+] Season $sid | $normName | $($totalHp.ToString('N0')) HP (base $($baseHp.ToString('N0')) x $normalMult)" -ForegroundColor Green
            }
          }
        }
      }
    }
  }
}

$data.hardModeSnapshots = @($hardSnapshots.Values | Sort-Object seasonId)
$data.meta.lastUpdated = (Get-Date).ToString("yyyy-MM-dd")
if ($livePatch -and -not ($data.patches -contains $livePatch)) {
  $data.meta.previousPatch = $data.meta.latestPatch
  $data.meta.latestPatch   = $livePatch
  $data.patches            = @($data.patches + $livePatch)
}

if ($DryRun) {
  Write-Host "`n[DRY RUN] Would add $addedCount new normal-mode appearance(s). No files written." -ForegroundColor Yellow
  exit 0
}

$jsonOut = $data | ConvertTo-Json -Depth 12
Set-Content -Path $JsonPath -Value $jsonOut -Encoding UTF8
Write-DataJs -JsonText $jsonOut -OutFile $JsPath

Write-Host "`n[DONE] Added $addedCount new appearance(s). Updated $JsonPath and $JsPath." -ForegroundColor Green
