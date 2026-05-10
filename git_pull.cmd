$timestamp = Get-Date -Format "yyyy/M/d HH:mm:ss"
git remote add origin "git@github.com:avis-illusio/Writest.git"
git add .
git commit -m "$timestamp"
git branch -M main
git push -u origin main --force