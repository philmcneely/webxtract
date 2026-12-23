#!/bin/sh
set -eu
cd "$(dirname "$0")"
commit=25528c1c5e872a67638ddabebeffc331f6d77db2
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
if [ -z "${1:-}" ];then
 curl -fsSL "https://codeload.github.com/firecrawl/firecrawl/tar.gz/$commit" -o "$dir/src.tgz"
fi
tar -xzf "${1:-$dir/src.tgz}" --strip-components=2 -C "$dir" "firecrawl-$commit/apps/local" "firecrawl-$commit/apps/api/native/crates/firecrawl-core/src/html.rs"
mkdir -p src
cp "$dir/local/src/markdown.rs" src/
cp "$dir/api/native/crates/firecrawl-core/src/html.rs" src/
sed -n '17,24p;41,67p;98,119p;227,252p;680,989p' "$dir/local/src/scrape.rs" >src/parser.rs
test -e Cargo.lock || cp "$dir/local/Cargo.lock" .
cargo build --locked --release
