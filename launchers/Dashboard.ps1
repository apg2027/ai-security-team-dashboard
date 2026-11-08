# ── SCYLAX Mission Control — one-click SSH tunnel launcher (Windows PowerShell) ──
# The dashboard is bound to 127.0.0.1:__PORT__ on your server. This opens a secure SSH
# tunnel, then your browser. Keep this window open to hold the tunnel.
$SshTarget = "{{SSH_TARGET}}"
$Port = __PORT__
Write-Host "Opening secure tunnel to $SshTarget ..."
$tunnel = Start-Process ssh -ArgumentList "-N","-L","$($Port):127.0.0.1:$($Port)","$SshTarget" -PassThru -NoNewWindow
Start-Sleep -Seconds 2
$Url = "http://localhost:$Port"
Write-Host "SCYLAX Mission Control: $Url   (close this window to drop the tunnel)"
Start-Process $Url
Wait-Process -Id $tunnel.Id
