#!/usr/bin/env bash
# Runs linejudge for the GitHub Action. See action.yml for the inputs.
set -uo pipefail

if [[ -n "${INPUT_COMMAND:-}" ]]; then
  read -r -a command <<< "$INPUT_COMMAND"
else
  # Installed and started from a folder of its own. npx would first obey the node_modules and the .npmrc of the
  # repository that is being checked, and so run code from a stranger's pull request.
  home="$RUNNER_TEMP/linejudge-cli"
  mkdir -p "$home"
  (cd "$home" && npm install --prefix . --no-save --no-audit --no-fund --ignore-scripts "linejudge@$INPUT_VERSION") || exit 2
  command=(node "$home/node_modules/linejudge/dist/cli.js")
fi

options=(--fail-on "$INPUT_FAIL_ON")
if [[ "$INPUT_SEMANTIC" == "true" ]]; then
  options+=(--semantic)
  [[ -n "$INPUT_PROVIDER" ]] && options+=(--provider "$INPUT_PROVIDER")
  [[ -n "$INPUT_MODEL" ]] && options+=(--model "$INPUT_MODEL")
fi

# "--" comes first, so a path that starts with a dash is never read as an option.
targets=(--)
while IFS= read -r path; do
  [[ -n "$path" ]] && targets+=("$path")
done <<< "$INPUT_PATHS"

# File names and headings are printed from here on. A line such as "::error::" in them must not be obeyed.
token="$(node -p 'crypto.randomUUID()')"
echo "::stop-commands::$token"
trap 'echo "::$token::"' EXIT

# The repository may hold a link with this name. The report must not be written through it.
rm -f -- "$INPUT_SARIF_FILE"
"${command[@]}" "${options[@]}" --format sarif "${targets[@]}" > "$INPUT_SARIF_FILE"
status=$?
# 1 means that something was found. Anything above is a failure of the run itself.
if ((status > 1)) || [[ ! -s "$INPUT_SARIF_FILE" ]]; then
  rm -f -- "$INPUT_SARIF_FILE"
  exit $((status > 1 ? status : 2))
fi
echo "sarif-file=$INPUT_SARIF_FILE" >> "${GITHUB_OUTPUT:-/dev/null}"

# Once more for the log. Model answers come from the cache this time.
"${command[@]}" "${options[@]}" "${targets[@]}"
