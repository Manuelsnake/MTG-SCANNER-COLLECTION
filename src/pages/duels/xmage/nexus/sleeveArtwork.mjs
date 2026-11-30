const motifs = {
  moon: '<circle r="17"/><path d="M5-13a15 15 0 1 0 8 20A14 14 0 0 1 5-13Z"/><path d="M0-23v3m0 40v3m-23-23h3m40 0h3"/>',
  stone: '<path d="M0-19 15-7 10 15-11 13-15-4Z M0-19 5-2 15-7 M5-2 10 15 M5-2-11 13 M5-2-15-4"/>',
  flame: '<path d="M0-19C1-9 13-6 13 4a13 13 0 1 1-26 0c0-5 4-10 6-12 1 5 3 7 5 7C-5-8-2-15 0-19Z"/><path d="M-4 8c0-4 5-6 5-9 4 6 6 9 4 12s-9 2-9-3Z"/>',
  book: '<path d="M0-9Q-10-16-19-10v21Q-9 8 0 16q9-8 19-5v-21Q10-16 0-9Zm0 0v25M-14-5q5-2 9 1m-9 4q5-2 9 1m10-5q4-3 9-1M5 1q4-3 9-1M0-15v-7m-3 3h6"/>',
  gate: '<path d="M-18 15h36M-15 13V0a15 15 0 0 1 30 0v13M-10 13V0a10 10 0 0 1 20 0v13M0-5l5 6-5 6-5-6Z"/><circle cy="-21" r="1"/>',
}

// The first four IDs are already persisted and exchanged by the room client.
const styles = [
  ['classic', 'Sigillo lunare', '#091733', '#d8b77a', '#88d8fd', 'moon'],
  ['midnight', 'Ossidiana', '#171e29', '#92a3b8', '#edf3fb', 'stone'],
  ['wood', 'Archivio', '#302333', '#af8c5f', '#f4d8a3', 'book'],
  ['nebula', 'Portale', '#111c35', '#62beb9', '#d7b4ff', 'gate'],
  ['ember', 'Brace', '#301922', '#cc825a', '#ffc171', 'flame'],
]

export const sleeves = styles.map(([id, name, base, trim, light, motif]) => ({
  id, name, kind: 'image',
  imageUrl: 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 63 88">
    <defs><radialGradient id="glow"><stop stop-color="${light}" stop-opacity=".32"/><stop offset="1" stop-color="${base}"/></radialGradient></defs>
    <rect width="63" height="88" rx="5" fill="${base}"/><rect x="2" y="2" width="59" height="84" rx="4" fill="url(#glow)" stroke="${trim}"/>
    <rect x="5" y="5" width="53" height="78" rx="3" fill="none" stroke="${trim}" opacity=".52"/>
    <path d="M7 20V7h12m25 0h12v13m0 48v13H44m-25 0H7V68" stroke="${light}" opacity=".67" fill="none"/>
    <path d="M31.5 13 55 44 31.5 75 8 44Z" fill="none" stroke="${trim}" opacity=".59"/>
    <g transform="translate(31.5 44)" fill="none" stroke="${light}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${motifs[motif]}</g>
  </svg>`),
}))
