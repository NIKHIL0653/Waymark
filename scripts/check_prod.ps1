$ErrorActionPreference = 'Stop'

$ServiceName = if ($env:WAYMARK_SERVICE_NAME) { $env:WAYMARK_SERVICE_NAME } else { 'waymark-api' }
$Region = if ($env:WAYMARK_GCP_REGION) { $env:WAYMARK_GCP_REGION } else { 'us-central1' }
$ApiUrl = if ($env:WAYMARK_API_URL) { $env:WAYMARK_API_URL } else { 'https://waymark-api-249594702657.us-central1.run.app' }
$GcsBucket = if ($env:WAYMARK_GCS_BUCKET) { $env:WAYMARK_GCS_BUCKET } else { 'gs://waymark-media-project-f7dbacd9-8e41-418c-8f2' }

Write-Host '=== Waymark Read-Only Production Diagnostics ===' -ForegroundColor Cyan

# 1. Readiness probe
Write-Host "[1/4] GET $ApiUrl/readyz" -ForegroundColor Yellow
try {
    $readyz = Invoke-RestMethod -Uri "$ApiUrl/readyz" -Method GET -TimeoutSec 15
    $readyz | ConvertTo-Json -Depth 4
}
catch {
    Write-Host "WARN: /readyz probe failed: $($_.Exception.Message)" -ForegroundColor Red
}

# 2. Cloud Run env & secret NAMES ONLY (never prints values)
Write-Host "[2/4] Cloud Run service env/secret NAMES ($ServiceName, $Region)" -ForegroundColor Yellow
try {
    $serviceJson = gcloud run services describe $ServiceName --region $Region --format json
    if ($LASTEXITCODE -eq 0 -and $serviceJson) {
        $svc = $serviceJson | ConvertFrom-Json
        $envItems = $svc.spec.template.spec.containers[0].env
        $names = $envItems | ForEach-Object {
            $kind = if ($_.valueFrom.secretKeyRef) { 'secret' } else { 'env' }
            [PSCustomObject]@{ Name = $_.name; Source = $kind }
        } | Sort-Object Source, Name
        $names | Format-Table -AutoSize
    } else {
        Write-Host 'WARN: gcloud run services describe returned non-zero.' -ForegroundColor Red
    }
}
catch {
    Write-Host "WARN: Could not inspect Cloud Run service: $($_.Exception.Message)" -ForegroundColor Red
}

# 3. GCS bucket object count (metadata only)
Write-Host "[3/4] GCS bucket object count ($GcsBucket)" -ForegroundColor Yellow
try {
    $objects = gcloud storage ls -r "$GcsBucket/**" 2>$null
    if ($LASTEXITCODE -eq 0) {
        $count = ($objects | Where-Object { $_ -and -not $_.EndsWith(':') -and -not $_.EndsWith('/') }).Count
        Write-Host "Object count: $count"
    } else {
        Write-Host 'Object count: 0 (or access unavailable)'
    }
}
catch {
    Write-Host "WARN: Could not count GCS objects: $($_.Exception.Message)" -ForegroundColor Red
}

# 4. Recent error logs (last 2 hours, limit 25)
Write-Host '[4/4] Recent Cloud Run errors (status>=400 or severity>=ERROR, last 2h, limit 25)' -ForegroundColor Yellow
$since = (Get-Date).ToUniversalTime().AddHours(-2).ToString('yyyy-MM-ddTHH:mm:ssZ')
$filter = 'resource.type="cloud_run_revision" AND resource.labels.service_name="' + $ServiceName + '" AND timestamp>="' + $since + '" AND (severity>=ERROR OR httpRequest.status>=400)'
try {
    gcloud logging read $filter --limit 25 --format="table(timestamp,severity,httpRequest.status,httpRequest.requestMethod,httpRequest.requestUrl,jsonPayload.error_code)"
}
catch {
    Write-Host "WARN: Could not query Cloud Run logs: $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host '=== Diagnostics complete (read-only) ===' -ForegroundColor Green
