# Arcadia shell integration for PowerShell (Windows PowerShell 5.1 and PowerShell 7+).
# Loaded with -NoExit -EncodedCommand after the user's profile, so it wraps whatever prompt the
# profile set (oh-my-posh, starship, ...). After each prompt it reports, through OSC 633 property
# sequences, the current folder and the plain text of the prompt's last line. Arcadia reads both to
# offer path completions; nothing else in the shell changes.
if (-not (Test-Path variable:global:__ArcadiaShellIntegration)) {
    $global:__ArcadiaShellIntegration = $true
    $global:__ArcadiaOriginalPrompt = $function:prompt

    function global:prompt {
        # Runs first so the wrapped prompt still sees the last command's $? and $LASTEXITCODE.
        $arcadiaOut = if ($global:__ArcadiaOriginalPrompt) { & $global:__ArcadiaOriginalPrompt }
        $arcadiaText = -join @($arcadiaOut)
        if (-not $arcadiaText) {
            $arcadiaText = "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) "
        }
        $arcadiaLines = $arcadiaText -split "`r?`n"
        $arcadiaLast = [regex]::Replace(
            $arcadiaLines[$arcadiaLines.Count - 1],
            '\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]',
            '')
        $arcadiaLocation = $executionContext.SessionState.Path.CurrentLocation
        $arcadiaCwd = if ($arcadiaLocation.Provider.Name -eq 'FileSystem') { $arcadiaLocation.ProviderPath } else { '' }
        $arcadiaEsc = [char]0x1b
        $arcadiaBel = [char]0x07
        $arcadiaCwd64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$arcadiaCwd))
        $arcadiaPrompt64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$arcadiaLast))
        "$arcadiaText$arcadiaEsc]633;P;ArcadiaCwd=$arcadiaCwd64$arcadiaBel$arcadiaEsc]633;P;ArcadiaPrompt=$arcadiaPrompt64$arcadiaBel"
    }
}
