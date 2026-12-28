#!/usr/bin/env bash
# Stage feed data without checking out or running code from a content branch.
set -euo pipefail
case "${GITHUB_REF:?}" in
  refs/heads/main) target=recipe-trends ;;
  refs/heads/menu-bot-tests) target=recipe-trends-test ;;
  *) echo "Refusing an unrecognized branch"; exit 1 ;;
esac
directory="${RUNNER_TEMP:?}/edition"
files=(weekly.json trending.json photos.json menu-history.json)

case "${1:?}" in
  review)
    mkdir -p "$directory"
    source="$target"
    if [[ "$target" == recipe-trends-test ]] && [[ -z "$(git ls-remote origin refs/heads/recipe-trends-test)" ]]; then
      source=recipe-trends
    fi
    git fetch -q --no-tags --depth=1 origin "refs/heads/$source"
    git rev-parse FETCH_HEAD > "$directory/base"
    for file in "${files[@]}"; do
      if [[ "$file" == menu-history.json ]] && ! git cat-file -e "FETCH_HEAD:$file" 2>/dev/null; then continue; fi
      git show "FETCH_HEAD:$file" > "$directory/$file"
    done
    python3 -u tools/menu_publish.py "$directory" "${2:?}"
    ;;
  publish)
    node tools/feeds.mjs "$directory" >/dev/null
    base=$(cat "$directory/base")
    export GIT_INDEX_FILE="$directory/index"
    git read-tree "$base"
    for file in "${files[@]}"; do
      if [[ "$file" == menu-history.json && ! -f "$directory/$file" ]]; then continue; fi
      blob=$(git hash-object -w "$directory/$file")
      git update-index --add --cacheinfo "100644,$blob,$file"
    done
    tree=$(git write-tree)
    if [[ "$tree" == "$(git rev-parse "$base^{tree}")" ]]; then
      echo "No changes qualified. Kept the last published edition." | tee -a "$GITHUB_STEP_SUMMARY"
      exit 0
    fi
    git diff --name-only "$base" "$tree" | tee -a "$GITHUB_STEP_SUMMARY"
    tip=$(git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit-tree "$tree" -p "$base" -m 'Publish reviewed Family Menu picks and previews [skip ci]')
    # Normal fast-forward only. A concurrent change must never be overwritten.
    git -c credential.helper='!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f' push origin "$tip:refs/heads/$target"
    test "$(git ls-remote origin "refs/heads/$target" | cut -f1)" = "$tip"
    echo "Verified commit $tip on $target" | tee -a "$GITHUB_STEP_SUMMARY"
    ;;
  *) exit 2 ;;
esac
