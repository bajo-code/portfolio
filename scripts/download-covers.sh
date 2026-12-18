#!/usr/bin/env bash
set -euo pipefail

# Downloads the collection's artwork into public/albums/<id>/: each album's front cover, plus the
# booklet's back page where collection.json lists one. Albums and their MusicBrainz release groups come from collection.json,
# and the paths of the files found (relative to the album's folder) are written back into it.
# Sources: MusicBrainz release data and the Cover Art Archive. Requires curl and jq.
#
# Usage: scripts/download-covers.sh [album id ...]   (no ids: every album)
#
# The archive's JPEGs are two to five times larger than the page needs: afterwards run
# node scripts/optimize-images.mjs [album id ...], which converts them to AVIF and WebP at the
# sizes the page draws and points collection.json at the results.

USER_AGENT="discography-demo/0.1 (local demo)"

dir="public/albums"
config="$dir/collection.json"
if [[ ! -f $config ]]; then
  echo "No $config" >&2
  exit 1
fi

# Records an album's file in collection.json (field relative to the album's folder), if the file exists.
set_path() {
  local slug=$1 field=$2 file=$3 updated
  [[ -f "$dir/$slug/$file" ]] || return 0
  updated=$(jq --arg id "$slug" --arg field "$field" --arg file "$file" \
    '(.albums[] | select(.id == $id))[$field] = $file' "$config")
  printf '%s\n' "$updated" >"$config"
}

fetch() {
  # MusicBrainz answers 503 when it is rate limiting, so retry with a pause.
  curl --silent --show-error --location --fail --retry 4 --retry-delay 5 --max-time 60 --user-agent "$USER_AGENT" "$@"
}

# Downloads to a temporary file and only then replaces the target, so a failed request (the
# Cover Art Archive answers 500 now and then) keeps the existing file and the run goes on.
save() {
  local url=$1 file=$2
  if fetch "$url" --output "$file.part"; then
    mv "$file.part" "$file"
  else
    rm -f "$file.part"
    echo "  could not download $url; kept any existing file"
    return 1
  fi
}

# Keeps one panel of a scan that shows several: left or right for a two-page spread, n/m for the
# nth of m equal panels side by side (a foldout), or n/m,r/s for the panel in column n of m and
# row r of s (a poster folded in four).
take_part() {
  local file=$1 part=$2 column row
  command -v sips >/dev/null || return 0
  case $part in
    left) column=1/2 ;;
    right) column=2/2 ;;
    */*,*/*) column=${part%,*} row=${part#*,} ;;
    */*) column=$part ;;
    *) echo "  unknown part $part; kept the whole scan"; return 0 ;;
  esac
  crop_column "$file" "$column"
  if [[ -n ${row:-} ]]; then
    # sips silently refuses a crop that ends on the bottom edge (one ending on the right edge
    # works), so a row is cut as a column of the scan turned a quarter: row r of s from the top is
    # then column s - r + 1 from the left.
    sips --rotate 90 "$file" >/dev/null
    crop_column "$file" "$((${row#*/} - ${row%/*} + 1))/${row#*/}"
    sips --rotate 270 "$file" >/dev/null
  fi
  return 0
}

# Crops a file to the nth of m equal columns. sips reads a crop offset of 0 as "centred", so the
# first column is cut as the last column of a mirrored copy. The crop is written to a copy, since
# in place sips sometimes leaves the file uncropped without an error.
crop_column() {
  local file=$1 n=${2%/*} m=${2#*/} width height size offset
  width=$(sips -g pixelWidth "$file" | awk '/pixelWidth/ { print $2 }')
  height=$(sips -g pixelHeight "$file" | awk '/pixelHeight/ { print $2 }')
  size=$((width / m))
  offset=$(((n - 1) * width / m))
  ((n == 1 || n == m)) && offset=$((width - size))
  ((n == 1)) && sips --flip horizontal "$file" >/dev/null
  sips --cropToHeightWidth "$height" "$size" --cropOffset 0 "$offset" "$file" --out "${file%.*}.crop.jpg" >/dev/null
  mv "${file%.*}.crop.jpg" "$file"
  ((n == 1)) && sips --flip horizontal "$file" >/dev/null
  return 0
}

# Saves the booklet's back page. No tag marks it reliably, so collection.json lists it per album
# (musicbrainz.bookletBack) as release/image ID, with @left or @right to take one half of a
# two-page spread, @n/m for the nth of m panels of a foldout, or @n/m,r/s for one panel of a poster
# folded in four (column, then row).
fetch_booklet_back() {
  local slug=$1 source=$2 half='' file
  if [[ $source == *@* ]]; then
    half=${source#*@}
    source=${source%@*}
  fi
  file="$dir/$slug/booklet-back.jpg"
  save "https://coverartarchive.org/release/${source%/*}/${source#*/}-1200.jpg" "$file" || return 0
  [[ -n $half ]] && take_part "$file" "$half"
  echo "  booklet back: $source${half:+ ($half)}"
}

# musicbrainz.coverRelease takes the front cover from that release instead of the release group's
# chosen image (when that one is small).
# Fields are split on the unit separator: tabs count as whitespace, so empty fields would collapse.
while IFS=$'\x1f' read -r slug group booklet_back cover_release; do
  if (($#)) && [[ " $* " != *" $slug "* ]]; then continue; fi
  echo "Downloading $slug"
  mkdir -p "$dir/$slug"
  cover="release-group/$group"
  [[ -n $cover_release ]] && cover="release/$cover_release"
  save "https://coverartarchive.org/$cover/front-1200" "$dir/$slug/cover.jpg" >/dev/null 2>&1 \
    || save "https://coverartarchive.org/$cover/front-500" "$dir/$slug/cover.jpg" || true
  if [[ -n ${booklet_back:-} ]]; then
    fetch_booklet_back "$slug" "$booklet_back"
  fi
  set_path "$slug" cover "cover.jpg"
  set_path "$slug" bookletBack "booklet-back.jpg"
done < <(jq -r '.albums[] | [.id, .musicbrainz.releaseGroup, (.musicbrainz.bookletBack // ""), (.musicbrainz.coverRelease // "")] | join("\u001f")' "$config")
