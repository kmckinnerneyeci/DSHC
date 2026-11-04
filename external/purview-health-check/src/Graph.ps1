# Minimal Microsoft Graph client: paging, throttling back-off, no SDK dependency.

function Invoke-PhcGraph {
    param(
        [Parameter(Mandatory)][string]$Token,
        [Parameter(Mandatory)][string]$Uri,
        [string]$Method = 'GET',
        $Body,
        [switch]$All,
        [switch]$Advanced,          # adds ConsistencyLevel: eventual for advanced queries
        [string]$Version = 'v1.0',
        [int]$MaxRetries = 6
    )
    $url = if ($Uri -match '^https://') { $Uri } else { "https://graph.microsoft.com/$Version$Uri" }
    $headers = @{ Authorization = "Bearer $Token" }
    if ($Advanced) { $headers['ConsistencyLevel'] = 'eventual' }
    $results = [System.Collections.Generic.List[object]]::new()

    while ($url) {
        $attempt = 0
        while ($true) {
            try {
                $params = @{ Method = $Method; Uri = $url; Headers = $headers; ErrorAction = 'Stop' }
                if ($null -ne $Body) { $params.Body = ($Body | ConvertTo-Json -Depth 10); $params.ContentType = 'application/json' }
                $resp = Invoke-RestMethod @params
                break
            }
            catch {
                $status = $_.Exception.Response.StatusCode.value__
                if (($status -in 429, 502, 503, 504) -and $attempt -lt $MaxRetries) {
                    $retryAfter = $_.Exception.Response.Headers.RetryAfter.Delta.TotalSeconds
                    if (-not $retryAfter) { $retryAfter = [math]::Pow(2, $attempt + 1) }
                    Start-Sleep -Seconds ([int]$retryAfter)
                    $attempt++
                    continue
                }
                throw
            }
        }
        if ($null -ne $resp.value -and $resp.PSObject.Properties['value']) {
            foreach ($v in $resp.value) { $results.Add($v) }
            $url = if ($All) { $resp.'@odata.nextLink' } else { $null }
        }
        else {
            return $resp
        }
    }
    return $results.ToArray()
}
