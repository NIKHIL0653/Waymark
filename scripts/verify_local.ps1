$ErrorActionPreference = 'Stop'

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$BackendDir = Join-Path $RepoRoot 'backend'
$MobileDir = Join-Path $RepoRoot 'mobile'

function Assert-LastExit {
    param([string]$StepName)
    if ($LASTEXITCODE -ne 0) {
        Write-Error "FAILED: $StepName (exit code $LASTEXITCODE)"
        exit $LASTEXITCODE
    }
}

Write-Host '=== Waymark Local Verification (PowerShell 5.1) ===' -ForegroundColor Cyan

# Ensure ENV=test and DATABASE_URL is unset so local tests ignore .env and stay isolated from remote DBs
$env:ENV = 'test'
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
$env:EXPO_NO_TELEMETRY = '1'

# 1. Backend lint, typecheck, and pytest
Push-Location $BackendDir
try {
    Write-Host '[1/7] Backend ruff check...' -ForegroundColor Yellow
    uv run ruff check .
    Assert-LastExit 'backend ruff check'

    Write-Host '[2/7] Backend mypy...' -ForegroundColor Yellow
    uv run --extra dev mypy app
    Assert-LastExit 'backend mypy'

    Write-Host '[3/7] Backend pytest (DATABASE_URL unset)...' -ForegroundColor Yellow
    $pytestOutput = uv run --extra dev --extra gcp pytest -v 2>&1
    $pytestExit = $LASTEXITCODE
    $pytestOutput | ForEach-Object { Write-Host $_ }
    $skippedLine = ($pytestOutput | Select-String -Pattern 'test_postgres_integration\.py\s+(s+)' | Select-Object -First 1)
    if ($skippedLine) {
        $skipCount = $skippedLine.Matches[0].Groups[1].Value.Length
        Write-Host "PostGIS integration skipped count: $skipCount" -ForegroundColor DarkYellow
    } else {
        Write-Host 'PostGIS integration skipped count: 0' -ForegroundColor Green
    }
    if ($pytestExit -ne 0) {
        Write-Error "FAILED: backend pytest (exit code $pytestExit)"
        exit $pytestExit
    }

    # 2. OpenAPI parity check (offline, no server binding required)
    Write-Host '[4/7] OpenAPI TypeScript parity check...' -ForegroundColor Yellow
    $tempOpenApi = Join-Path $env:TEMP 'waymark_openapi_check.json'
    $tempTypes = Join-Path $env:TEMP 'waymark_api_generated_check.ts'
    uv run python -c "import json, sys; from pathlib import Path; from app.main import app; Path(sys.argv[1]).write_text(json.dumps(app.openapi(), indent=2), encoding='utf-8')" $tempOpenApi
    Assert-LastExit 'dump FastAPI OpenAPI JSON'
}
finally {
    Pop-Location
}

Push-Location $MobileDir
try {
    npx openapi-typescript $tempOpenApi -o $tempTypes
    Assert-LastExit 'generate temp OpenAPI TS types'

    $committedPath = Join-Path $MobileDir 'src\types\api.generated.ts'
    $committedNorm = (Get-Content -Path $committedPath -Raw) -replace "`r`n", "`n"
    $tempNorm = (Get-Content -Path $tempTypes -Raw) -replace "`r`n", "`n"
    Remove-Item -Path $tempOpenApi, $tempTypes -ErrorAction SilentlyContinue

    if ($committedNorm.TrimEnd() -ne $tempNorm.TrimEnd()) {
        Write-Error 'FAILED: mobile/src/types/api.generated.ts is out of date with backend OpenAPI schema. Run npm run gen:api-types.'
        exit 1
    }
    Write-Host 'OpenAPI parity OK.' -ForegroundColor Green

    # 3. Mobile typecheck, regression tests, web export, and native-leak scan
    Write-Host '[5/7] Mobile tsc --noEmit...' -ForegroundColor Yellow
    npx tsc --noEmit
    Assert-LastExit 'mobile tsc --noEmit'

    Write-Host '[6/7] Mobile regression tests...' -ForegroundColor Yellow
    node --experimental-strip-types --test tests/p1_regressions.test.mjs
    Assert-LastExit 'mobile regression tests'

    Write-Host '[7/7] Expo web export & native-leak scan...' -ForegroundColor Yellow
    npx expo export --platform web
    Assert-LastExit 'expo export --platform web'

    $bundleMatches = Select-String -Path 'dist\_expo\static\js\web\*.js' -Pattern 'ExpoSQLite|TaskManager|RNShare'
    if ($bundleMatches) {
        $bundleMatches | ForEach-Object { Write-Host $_ -ForegroundColor Red }
        Write-Error 'FAILED: forbidden native module leaked into web bundle.'
        exit 1
    }
    Write-Host 'Web bundle native-leak scan OK (0 matches).' -ForegroundColor Green
}
finally {
    Pop-Location
}

Write-Host '=== ALL LOCAL VERIFICATION CHECKS PASSED ===' -ForegroundColor Green
exit 0
