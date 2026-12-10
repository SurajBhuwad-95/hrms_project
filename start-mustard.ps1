$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
foreach ($requiredCommand in @('python', 'node', 'npm.cmd', 'docker')) {
    if (!(Get-Command $requiredCommand -ErrorAction SilentlyContinue)) {
        throw "Install $requiredCommand before starting Mustard HR Portal."
    }
}
if (!(Test-Path -LiteralPath 'node_modules/@supabase/supabase-js/package.json')) {
    npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'JavaScript dependency installation failed.' }
}
if (Test-Path -LiteralPath '.local-tools/pypdf') {
    $env:PYTHONPATH = ((Resolve-Path -LiteralPath '.local-tools').Path,
        $env:PYTHONPATH | Where-Object { $_ }) -join [IO.Path]::PathSeparator
}
python -c "import phonenumbers, pypdf, reportlab"
if ($LASTEXITCODE -ne 0) {
    throw 'Install the Python dependencies with python -m pip install -r requirements.txt.'
}
npm.cmd run demo
exit $LASTEXITCODE
