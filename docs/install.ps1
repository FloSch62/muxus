# Installs Muxus on Windows, or updates it to the latest release:
#
#   irm https://muxus.app/install.ps1 | iex
#
# It runs the regular installer without its pages. Muxus is installed for the
# current user, or for all users where it already is.

& {
    $ErrorActionPreference = 'Stop'
    # Windows PowerShell downloads many times slower while it draws its progress bar.
    $ProgressPreference = 'SilentlyContinue'

    $site = 'https://muxus.app'
    $releases = 'https://github.com/FloSch62/muxus/releases/download'

    function Get-InstalledVersion {
        $uninstall = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
        Get-ItemProperty "HKCU:\$uninstall", "HKLM:\$uninstall" -ErrorAction SilentlyContinue |
            Where-Object { $_.DisplayName -like 'Muxus *' } |
            ForEach-Object { $_.DisplayVersion }
    }

    # What the computer has, also where PowerShell itself runs under emulation.
    $processor = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment').PROCESSOR_ARCHITECTURE
    $architecture = switch ($processor) {
        'AMD64' { 'x64' }
        'ARM64' { 'arm64' }
        default { throw "Muxus was not installed: there is no installer for $processor." }
    }

    # The website names a release only once all its installers are attached. GitHub
    # calls it the latest one from the moment it is published.
    $version = (Invoke-RestMethod "$site/latest.json" -UseBasicParsing).version
    if ($version -notmatch '^\d[0-9A-Za-z.-]*$') {
        throw "Muxus was not installed: $site/latest.json names no version."
    }
    if (@(Get-InstalledVersion) -contains $version) {
        Write-Host "Muxus $version is already installed. It is the latest release."
        return
    }
    # The installer would close it, along with every session.
    if (Get-Process muxus -ErrorAction SilentlyContinue) {
        throw 'Muxus was not installed: it is running. Quit Muxus and run this from another terminal, or update it under Settings > About.'
    }

    $file = "muxus-$version-win-$architecture.exe"
    $temporary = Join-Path ([IO.Path]::GetTempPath()) "muxus-$([guid]::NewGuid())"
    New-Item -ItemType Directory $temporary | Out-Null
    try {
        $feed = Join-Path $temporary 'latest.yml'
        Invoke-WebRequest "$releases/v$version/latest.yml" -OutFile $feed -UseBasicParsing
        $entry = [regex]::Escape($file) + '"?\s+sha512:\s*"?([A-Za-z0-9+/=]+)'
        if ((Get-Content $feed -Raw) -notmatch $entry) {
            throw "Muxus was not installed: release $version has no $file."
        }
        $expected = $Matches[1]

        Write-Host "Downloading $file"
        $installer = Join-Path $temporary $file
        Invoke-WebRequest "$releases/v$version/$file" -OutFile $installer -UseBasicParsing
        $stream = [IO.File]::OpenRead($installer)
        try {
            $actual = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash($stream))
        } finally {
            $stream.Dispose()
        }
        if ($actual -cne $expected) {
            throw "Muxus was not installed: the checksum of $file does not match."
        }

        Write-Host "Installing Muxus $version"
        $process = Start-Process $installer -ArgumentList '/S' -Wait -PassThru
        if (@(Get-InstalledVersion) -notcontains $version) {
            throw "Muxus was not installed: the installer ended with code $($process.ExitCode)."
        }
    } finally {
        Remove-Item $temporary -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Muxus $version is installed. Open it from the Start menu."
}
