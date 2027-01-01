#!/usr/bin/env bash
# Generates sbom.json (CycloneDX 1.5) with syft.
#
# Feedrico is a Rust workspace (Cargo.lock) + Node/Svelte (package-lock.json).
# Syft reads both lockfiles directly — no build step needed.
#
# Usage: bash tools/generate-sbom.sh [output-file]
set -euo pipefail

cd "$(dirname "$0")/.."

OUTPUT="${1:-sbom.json}"

# Install syft if not already available
if ! command -v syft &> /dev/null; then
    echo "Installing syft..." >&2
    curl -sSfL https://raw.githubusercontent.com/anchore/syft/main/install.sh | sh -s -- -b /tmp/sbom-bin >&2
    export PATH="/tmp/sbom-bin:$PATH"
fi

# Read the project version
VERSION=$(node -p "require('./package.json').version" 2>/dev/null || echo "0.0.0")

echo "Generating SBOM for feedrico ${VERSION}..." >&2

syft scan dir:. \
    --output "cyclonedx-json=${OUTPUT}" \
    --source-name "feedrico" \
    --source-version "${VERSION}" \
    --exclude './node_modules/**' \
    --exclude './target/**' \
    --exclude './dist/**' \
    --exclude './site/**' \
    --exclude './.git/**' \
    --exclude './.github/**' \
    2>&1

echo "SBOM written to ${OUTPUT}" >&2
