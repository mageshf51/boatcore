#!/usr/bin/env bash
# Existing BoatCore InstaBox installation: build first, then switch both services.
# Keeps api/.env, uploads, SQL data, PWA files and the known local mobile/chat fixes.
set -Eeuo pipefail
umask 077
project=${BOATCORE_PROJECT_ROOT:-/data/boatcore}
private=${BOATCORE_PRIVATE_ROOT:-/data/boatcore-private}
cd "$project"
target_ref=${BOATCORE_TARGET_REF:-origin/main}
if [[ "$target_ref" == origin/main ]]; then git fetch origin main; fi
old=$(git rev-parse HEAD)
target=$(git rev-parse "$target_ref^{commit}")
git merge-base --is-ancestor "$old" "$target"
mkdir -p "$private"
stage=$(mktemp -d "$private/release-XXXXXXXX")
backup=$(mktemp -d "$private/previous-release-XXXXXXXX")
stopped=0
head_changed=0
build_moved=0
modules_moved=0

rollback() {
  local status=$?
  (( status != 0 )) || status=1
  trap - ERR INT TERM
  set +e
  if (( stopped )); then
    sudo systemctl stop boatcore-app.service boatcore-api.service
    if (( head_changed )); then
      git restore --worktree -- package-lock.json
      python3 - "$backup" <<'PY'
import json, subprocess, sys
from pathlib import Path
paths=json.loads((Path(sys.argv[1])/'overlapping-source.json').read_text())
if paths: subprocess.run(['git','restore','--worktree','--',*paths],check=True)
PY
      git reset --keep "$old"
    fi
    python3 - "$backup" <<'PY'
import json, shutil, sys
from pathlib import Path
backup=Path(sys.argv[1])
for name in json.loads((backup/'overlapping-source.json').read_text()):
    shutil.copy2(backup/'original-source'/name,Path.cwd()/name)
PY
    [[ ! -f "$backup/package-lock.json" ]] || cp "$backup/package-lock.json" package-lock.json
    if (( build_moved )); then
      [[ ! -d app/.next ]] || mv app/.next "$backup/failed-build"
      mv "$backup/app-build" app/.next
    fi
    if (( modules_moved )); then
      [[ ! -d node_modules ]] || mv node_modules "$backup/failed-modules"
      mv "$backup/node_modules" node_modules
    fi
    sudo systemctl start boatcore-api.service boatcore-app.service
  fi
  echo "Update stopped. Review the error above. Previous release: $backup" >&2
  exit "${status:-1}"
}
trap rollback ERR INT TERM

# Merge local source fixes before building; stop before downtime on a conflict.
git archive "$target" | tar -x -C "$stage"
python3 - "$old" "$target" "$stage" "$backup" <<'PY'
import json, subprocess, sys
from pathlib import Path
stage=Path(sys.argv[3]); backup=Path(sys.argv[4])
changed=set(subprocess.check_output(['git','diff','--name-only',sys.argv[1],sys.argv[2]],text=True).splitlines())
dirty=set(subprocess.check_output(['git','diff','--name-only'],text=True).splitlines())
if subprocess.check_output(['git','diff','--cached','--name-only'],text=True).strip():
    raise SystemExit('Commit or unstage your staged source edits before deploying.')
overlap=sorted((changed & dirty)-{'package-lock.json'})
for name in overlap:
    current=Path(name).read_bytes()
    base=subprocess.check_output(['git','show',sys.argv[1]+':'+name])
    incoming=(stage/name).read_bytes()
    if current==incoming: merged=current
    else:
        for filename,data in [('merge-current',current),('merge-base',base),('merge-incoming',incoming)]:
            (backup/filename).write_bytes(data)
        result=subprocess.run(['git','merge-file','-p',str(backup/'merge-current'),str(backup/'merge-base'),str(backup/'merge-incoming')],capture_output=True)
        if result.returncode: raise SystemExit('Source conflict needs review: '+name)
        merged=result.stdout
    original=backup/'original-source'/name
    original.parent.mkdir(parents=True,exist_ok=True)
    original.write_bytes(current)
    (stage/name).write_bytes(merged)
(backup/'overlapping-source.json').write_text(json.dumps(overlap))
PY

cp package-lock.json "$backup/package-lock.json"
git show "$old:package-lock.json" > "$backup/base-lock.json"
node "$stage/scripts/merge-package-lock.mjs" package-lock.json "$backup/base-lock.json" "$stage/package-lock.json" "$backup/merged-lock.json"
cp "$backup/merged-lock.json" "$stage/package-lock.json"

# Overlay user-owned tracked source edits and PWA assets on the staged release.
python3 - "$stage" "$backup" <<'PY'
from pathlib import Path
import json, shutil, subprocess, sys
root=Path.cwd(); stage=Path(sys.argv[1])
overlap=set(json.loads((Path(sys.argv[2])/'overlapping-source.json').read_text()))
dirty=subprocess.check_output(['git','diff','--name-only','-z']).decode().split('\0')
extra=subprocess.check_output(['git','ls-files','--others','--exclude-standard','-z']).decode().split('\0')
for name in set(dirty+extra):
    if not name or name=='package-lock.json' or name in overlap: continue
    path=Path(name)
    if path.is_absolute() or '..' in path.parts or '.env' in path.name or any(v in path.parts for v in ['uploads','data','node_modules','.git']):
        raise SystemExit('Unexpected private or data path in Git status: '+name)
    src=root/path; dst=stage/path
    if not src.is_file(): raise SystemExit('Unsupported removed or non-file source: '+name)
    if name in extra and dst.exists() and dst.read_bytes()!=src.read_bytes():
        raise SystemExit('An untracked file conflicts with the update: '+name)
    dst.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(src,dst)
# Next.js build-time environment stays on this private machine.
for src in (root/'app').glob('.env*'):
    if src.is_file() and not src.name.endswith('.example'): shutil.copy2(src,stage/'app'/src.name)
PY

(
  cd "$stage"
  npm ci --include=dev --no-fund
  npm test
  npm run build
)

# The app's SQL settings must still identify the private BoatCore database.
(
  cd api
  node --env-file=.env --input-type=module -e '
    if (process.env.DATA_MODE !== "sqlserver" || process.env.SQL_DATABASE !== "BoatCore" || process.env.SQL_HOST !== "127.0.0.1") throw Error("Unexpected SQL configuration");
  '
)
sudo systemctl stop boatcore-app.service boatcore-api.service
stopped=1
docker exec -i boatcore-sql sh -c 'SQLCMDPASSWORD="$MSSQL_SA_PASSWORD" /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -C -b -d BoatCore' < "$stage/database/004-pre-trip-expenses.sql"
git restore --worktree -- package-lock.json
python3 - "$backup" <<'PY'
import json, subprocess, sys
from pathlib import Path
paths=json.loads((Path(sys.argv[1])/'overlapping-source.json').read_text())
if paths: subprocess.run(['git','restore','--worktree','--',*paths],check=True)
PY
git merge --ff-only "$target"
head_changed=1
cp "$backup/merged-lock.json" package-lock.json
python3 - "$stage" "$backup" <<'PY'
import json, shutil, sys
from pathlib import Path
stage=Path(sys.argv[1]); backup=Path(sys.argv[2])
for name in json.loads((backup/'overlapping-source.json').read_text()):
    shutil.copy2(stage/name,Path.cwd()/name)
PY
if [[ -d app/.next ]]; then mv app/.next "$backup/app-build"; build_moved=1; fi
if [[ -d node_modules ]]; then mv node_modules "$backup/node_modules"; modules_moved=1; fi
mv "$stage/app/.next" app/.next
mv "$stage/node_modules" node_modules
sudo systemctl start boatcore-api.service boatcore-app.service
curl --fail --silent --show-error --retry 10 --retry-connrefused --retry-delay 2 --max-time 5 \
  http://127.0.0.1:3000/api/health | python3 -c 'import json,sys; v=json.load(sys.stdin); assert v.get("ok") is True and v.get("mode")=="sqlserver"; print(json.dumps(v))'
sudo systemctl is-active --quiet boatcore-api.service boatcore-app.service
trap - ERR INT TERM
printf 'Cloud update complete: %s\nPrevious code/build: %s\n' "$target" "$backup"
