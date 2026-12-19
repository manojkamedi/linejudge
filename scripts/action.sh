#!/usr/bin/env bash
# Runs linejudge for the GitHub Action. See action.yml for the inputs.
set -uo pipefail

if [[ -n "${INPUT_COMMAND:-}" ]]; then
  read -r -a command <<< "$INPUT_COMMAND"
else
  command=(npx --yes "linejudge@$INPUT_VERSION")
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

"${command[@]}" "${options[@]}" --format sarif "${targets[@]}" > "$INPUT_SARIF_FILE"
status=$?
# 1 means that something was found. Anything above is a failure of the run itself.
if ((status > 1)); then
  rm -f "$INPUT_SARIF_FILE"
  exit "$status"
fi

# Once more for the log. Model answers come from the cache this time.
"${command[@]}" "${options[@]}" "${targets[@]}"
