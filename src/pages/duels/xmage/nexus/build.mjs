import { build } from 'esbuild'
import postcss from 'postcss'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sleeves } from './sleeveArtwork.mjs'

const here = dirname(fileURLToPath(import.meta.url))
if (!process.argv[2]) throw new Error('Pass the verified patched Nexus v0.7.1 web directory')
const upstream = resolve(process.argv[2])

function assertReplace(source, target, replacement, label) {
  if (typeof target === 'string') {
    if (!source.includes(target)) throw new Error(`Missing patch target [${label}]: ${target.slice(0, 120)}`)
    return source.replace(target, replacement)
  }
  if (!target.test(source)) throw new Error(`Missing regex patch target [${label}]`)
  return source.replace(target, replacement)
}

function assertReplaceAll(source, target, replacement, label) {
  if (typeof target === 'string') {
    if (!source.includes(target)) throw new Error(`Missing patch target [${label}]: ${target.slice(0, 120)}`)
    return source.replaceAll(target, replacement)
  }
  if (!target.test(source)) throw new Error(`Missing regex patch target [${label}]`)
  return source.replaceAll(target, replacement)
}
const commit = 'c1c445e543b56165ead8017d08315fadebb8df70'
const embeddedRoot = 'document.querySelector(".mana-nexus")'
const artworkCache = await readFile(join(here, 'artworkCache.ts.txt'), 'utf8')
const sleeve = sleeves[0].imageUrl
const symbolDirectory = join(upstream, 'public', 'symbols')
const symbols = Object.fromEntries(await Promise.all(
  (await readdir(symbolDirectory)).filter(name => name.endsWith('.svg')).sort().map(async name => [
    name.slice(0, -4),
    'data:image/svg+xml;base64,' + (await readFile(join(symbolDirectory, name))).toString('base64'),
  ]),
))
const runtime = await build({
  stdin: {
    contents: await readFile(join(here, 'entry.tsx.txt'), 'utf8'),
    resolveDir: join(upstream, 'src'),
    sourcefile: 'manateca-nexus-entry.tsx',
    loader: 'tsx',
  },
  outfile: join(here, 'runtime.js'),
  write: false,
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  target: 'chrome120',
  minify: true,
  external: ['react', 'react/*', 'react-dom', 'react-dom/*'],
  define: { 'import.meta.env': JSON.stringify({ DEV: false, PROD: true, MODE: 'production', BASE_URL: '/' }) },
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl', '.woff2': 'dataurl' },
  plugins: [{
    name: 'manateca-webview',
    setup(builder) {
      builder.onResolve({ filter: /^manateca-duels-copy$/ }, () => ({ path: join(here, '..', 'userCopy.ts') }))
      builder.onResolve({ filter: /^manateca-library-stack$/ }, () => ({ path: 'library-stack', namespace: 'manateca' }))
      builder.onLoad({ filter: /^library-stack$/, namespace: 'manateca' }, async () => ({
        contents: await readFile(join(here, 'libraryStack.tsx.txt'), 'utf8'), loader: 'tsx', resolveDir: join(upstream, 'src'),
      }))
      builder.onResolve({ filter: /^manateca-field-mats$/ }, () => ({ path: 'field-mats', namespace: 'manateca' }))
      builder.onLoad({ filter: /^field-mats$/, namespace: 'manateca' }, async () => ({
        contents: await readFile(join(here, 'fieldMats.tsx.txt'), 'utf8'), loader: 'tsx', resolveDir: join(upstream, 'src'),
      }))
      builder.onResolve({ filter: /\.svg\?raw$/ }, ({ path, resolveDir }) => ({
        path: resolve(resolveDir, path.slice(0, -4)), namespace: 'nexus-svg-markup',
      }))
      builder.onLoad({ filter: /.*/, namespace: 'nexus-svg-markup' }, async ({ path }) => ({
        contents: await readFile(path, 'utf8'), loader: 'text',
      }))
      builder.onLoad({ filter: /[\\/]src[\\/]board[\\/]BoardZone\.css$/ }, async ({ path }) => {
        let cssSource = await readFile(path, 'utf8')
        cssSource = assertReplace(
          cssSource,
          '  animation: zonePriorityGlow 1.8s ease-in-out infinite;',
          '  animation: none;',
          'BoardZone.css static priority frame',
        )
        return { contents: cssSource, loader: 'css' }
      })
      builder.onLoad({ filter: /[\\/]src[\\/].*\.tsx?$/ }, async ({ path }) => {
        let source = await readFile(path, 'utf8')
        if (/[\\/]appearance[\\/]sleeves\.ts$/.test(path)) {
          source = assertReplace(source, "'jace' | 'bolas'", "'ember'", 'sleeves union')
          const definitions = /export const SLEEVES: SleeveDef\[\] = \[[\s\S]*?\n\]/
          if (!definitions.test(source)) throw new Error('Unexpected Nexus sleeve registry')
          source = source.replace(definitions, () => 'export const SLEEVES: SleeveDef[] = ' + JSON.stringify(sleeves))
        }
        if (/[\\/]net[\\/]Gateway\.ts$/.test(path)) {
          const pairing = "JSON.parse(sessionStorage.getItem('manateca-nexus-session') ?? 'null')"
          if (!source.includes(pairing)) throw new Error('Verified Gateway authentication patch missing')
          source = source.replace(pairing, '{ url: embeddedSocket, token: embeddedCredential }')
          source = assertReplace(source, 'return this.waitOpen(5000)', 'return this.waitOpen(15000)', 'Gateway waitOpen')
          source += "\nlet embeddedCredential = ''\nlet embeddedSocket = ''\nexport function setEmbeddedCredential(value: string, socket = '') { embeddedCredential = value; embeddedSocket = socket }\n"
        }
        if (/[\\/]cards[\\/]scryfallClient\.ts$/.test(path)) {
          source = assertReplace(
            source,
            'const DEFAULT_PACING: ScryfallPacing = { spacingMs: 150, maxConcurrent: 3, maxAttempts: 3 }',
            'const DEFAULT_PACING: ScryfallPacing = { spacingMs: 350, maxConcurrent: 1, maxAttempts: 1 }',
            'scryfallClient pacing',
          )
          source = assertReplace(source, 'const DEFAULT_BACKOFF_MS = 2000', 'const DEFAULT_BACKOFF_MS = 60_000', 'scryfallClient backoff')
          source = assertReplace(source, 'const MAX_BACKOFF_MS = 30_000', 'const MAX_BACKOFF_MS = 300_000', 'scryfallClient maxBackoff')
          source = assertReplace(source, 'let networkWindowMs = 0', 'let networkWindowMs = 0\nlet consecutive429s = 0', 'scryfallClient consecutive429s')
          source = assertReplace(
            source,
            '  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_BACKOFF_MS\n  return Math.min(seconds * 1000, MAX_BACKOFF_MS)',
            '  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_BACKOFF_MS\n  return Math.min(Math.max(seconds * 1000, DEFAULT_BACKOFF_MS), MAX_BACKOFF_MS)',
            'scryfallClient retryAfter',
          )
          source = assertReplace(
            source,
            `    if (res.status === 429) {
      throttle(retryAfterMs(res))
      if (task.attempts < pacing.maxAttempts) {
        ;(task.init.urgent ? urgentQueue : queue).unshift(task)
        return
      }
    }`,
            `    if (res.status === 429) {
      consecutive429s++
      const cooldown = consecutive429s <= 1 ? DEFAULT_BACKOFF_MS : consecutive429s === 2 ? 90_000 : 150_000
      throttle(Math.min(Math.max(retryAfterMs(res), cooldown), MAX_BACKOFF_MS))
      task.resolve(res)
      return
    }
    if (res.ok || res.status === 404) consecutive429s = 0`,
            'scryfallClient 429 escalation',
          )
        }
        if (/[\\/]board[\\/]useBadgeLayout\.ts$/.test(path)) {
          source = assertReplace(
            source,
            `export function useBadgeLayout(slotRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    let last = ''
    const run = (force: boolean) => {
      const zones = [...slot.querySelectorAll<HTMLElement>('[data-badge-zone]')]
      const signature = zones.map((z) => \`\${z.dataset.badgeZone}:\${z.childElementCount}:\${z.textContent?.length ?? 0}:\${z.className}\`).join('|')
      if (!force && signature === last) return
      last = signature
      for (const z of zones) {
        z.style.translate = ''
        z.removeAttribute('data-badge-hidden')
      }
      if (zones.length < 2) return
      const slotRect = slot.getBoundingClientRect()
      const mid = slotRect.top + slotRect.height / 2
      const boxes: BadgeBox[] = zones.map((z, i) => {
        const r = zoneRect(z)
        return {
          id: String(i),
          zone: z.dataset.badgeZone ?? '',
          edge: (r.top + r.bottom) / 2 < mid ? 'top' : 'bottom',
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
        }
      })
      const { shifts, hidden } = resolveBadgeLayout(boxes, { top: slotRect.top, bottom: slotRect.bottom })
      zones.forEach((z, i) => {
        const dy = shifts.get(String(i)) ?? 0
        if (dy) z.style.translate = \`0 \${dy}px\`
        if (hidden.has(String(i))) z.setAttribute('data-badge-hidden', 'true')
      })
    }
    run(false)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => run(true))
    observer.observe(slot)
    slot.querySelectorAll('[data-badge-zone]').forEach((z) => observer.observe(z))
    return () => observer.disconnect()
  })
}`,
            `export function useBadgeLayout(slotRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    let lastSig = ''
    let lastW = -1
    let lastH = -1
    let hadAdjustments = false
    const run = (force: boolean) => {
      const zones = slot.querySelectorAll<HTMLElement>('[data-badge-zone]')
      if (zones.length < 2 && !hadAdjustments) {
        lastSig = ''
        return
      }
      const w = slot.clientWidth
      const h = slot.clientHeight
      let signature = ''
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i]
        signature += (i > 0 ? '|' : '') + (z.dataset.badgeZone ?? '') + ':' + z.childElementCount + ':' + (z.textContent?.length ?? 0) + ':' + z.className
      }
      if (!force && signature === lastSig && w === lastW && h === lastH) return
      if (force && signature === lastSig && w === lastW && h === lastH) return
      lastSig = signature
      lastW = w
      lastH = h
      if (hadAdjustments || zones.length >= 2) {
        for (let i = 0; i < zones.length; i++) {
          zones[i].style.translate = ''
          zones[i].removeAttribute('data-badge-hidden')
        }
      }
      if (zones.length < 2) {
        hadAdjustments = false
        return
      }
      const slotRect = slot.getBoundingClientRect()
      const mid = slotRect.top + slotRect.height / 2
      const boxes: BadgeBox[] = []
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i]
        const r = zoneRect(z)
        boxes.push({
          id: String(i),
          zone: z.dataset.badgeZone ?? '',
          edge: (r.top + r.bottom) / 2 < mid ? 'top' : 'bottom',
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
        })
      }
      const { shifts, hidden } = resolveBadgeLayout(boxes, { top: slotRect.top, bottom: slotRect.bottom })
      let adjusted = false
      zones.forEach((z, i) => {
        const dy = shifts.get(String(i)) ?? 0
        if (dy) {
          z.style.translate = \`0 \${dy}px\`
          adjusted = true
        }
        if (hidden.has(String(i))) {
          z.setAttribute('data-badge-hidden', 'true')
          adjusted = true
        }
      })
      hadAdjustments = adjusted
    }
    run(false)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => run(true))
    observer.observe(slot)
    return () => observer.disconnect()
  })
}`,
            'useBadgeLayout perf cache',
          )
        }
        if (/[\\/]board[\\/]useBandFit\.ts$/.test(path)) {
          source = assertReplace(
            source,
            "mo?.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })",
            'mo?.observe(el, { childList: true })',
            'useBandFit MutationObserver',
          )
        }
        if (/[\\/]board[\\/]cardPositionRegistry\.ts$/.test(path)) {
          source = assertReplace(source, 'const EXPIRATION_MS = 3000', 'const EXPIRATION_MS = 3000\nexport const seenCardZones = new Map<string, string>()', 'cardPositionRegistry seenCardZones')
          source = assertReplace(
            source,
            '    size: size && size.w > 0 && size.h > 0 ? size : undefined,\n  })',
            '    size: size && size.w > 0 && size.h > 0 ? size : undefined,\n  })\n  if (zone) {\n    if (seenCardZones.size > 2000) seenCardZones.clear()\n    seenCardZones.set(String(id), zone)\n  }',
            'cardPositionRegistry record',
          )
          source = assertReplace(source, 'export function clearCardPositionRegistry() {\n  registry.clear()', 'export function clearCardPositionRegistry() {\n  registry.clear()\n  seenCardZones.clear()', 'cardPositionRegistry clear')
        }
        if (/[\\/]board[\\/]CardSlot\.tsx$/.test(path)) {
          source = assertReplace(
            source,
            "import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'",
            "import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'",
            'CardSlot memo import',
          )
          source = assertReplace(
            source,
            'getPreviousCardZone, recordCardPosition',
            'getPreviousCardZone, recordCardPosition, seenCardZones',
            'CardSlot seenCardZones import',
          )
          source = assertReplace(
            source,
            '  demo?:',
            '  landStack?: { key: string; name: string; count: number; follower?: boolean; spreadOpen?: boolean; onEnter?: () => void; onLeave?: () => void }\n  demo?:',
            'CardSlot landStack prop',
          )
          source = assertReplace(source, 'export default function CardSlot({', 'const CardSlot = memo(function CardSlot({', 'CardSlot memo open')
          source = assertReplace(source, '  demo,\n}: CardSlotProps)', '  demo,\n  landStack,\n}: CardSlotProps)', 'CardSlot landStack destructure')
          source = assertReplace(
            source,
            '          if (commandFrom || !prevZone || !curZoneClass || prevZone !== curZoneClass || controlTint || shift) {',
            '          if (commandFrom || !prevZone || !curZoneClass || prevZone !== curZoneClass || controlTint || shift) {\n            if (curZoneClass) seenCardZones.set(String(effectiveId), curZoneClass)',
            'CardSlot prevZone seenCardZones',
          )
          source = assertReplace(
            source,
            `          } else {
            noteFlightEvent({ kind: 'skip', reason: 'same-zone', cardId: String(effectiveId), detail: \`slot:\${prevZone || '?'}>\${curZoneClass || '?'}\` })
            setEntering(true)
          }
        } else {
          const mountZone = el.closest('.opponent-zone, .player-zone, .stack-zone, .hand-zone')
          noteFlightEvent({ kind: 'skip', reason: 'no-prev', cardId: String(effectiveId), detail: \`slot-mount:\${mountZone ? mountZone.className.split(' ')[0] : '?'}\` })
          setEntering(true)
        }`,
            `          } else {
            seenCardZones.set(String(effectiveId), curZoneClass)
            noteFlightEvent({ kind: 'skip', reason: 'same-zone', cardId: String(effectiveId), detail: \`slot:\${prevZone || '?'}>\${curZoneClass || '?'}\` })
          }
        } else {
          const mountZone = el.closest('.opponent-zone, .player-zone, .stack-zone, .hand-zone')
          const mountZoneClass = mountZone ? mountZone.className.split(' ')[0] : ''
          const hadZone = seenCardZones.get(String(effectiveId)) || ''
          if (mountZoneClass) seenCardZones.set(String(effectiveId), mountZoneClass)
          noteFlightEvent({ kind: 'skip', reason: 'no-prev', cardId: String(effectiveId), detail: \`slot-mount:\${mountZoneClass || '?'}\` })
          if (!hadZone && enteredThisTurn) setEntering(true)
        }`,
            'CardSlot seenCardZones mount',
          )
          source = assertReplace(
            source,
            '      data-card-name={cardName(card)}',
            "      data-card-name={cardName(card)}\n      data-land-stack={landStack?.key}\n      data-land-name={landStack?.name}\n      data-land-spread-open={landStack?.spreadOpen ? '1' : undefined}",
            'CardSlot landStack attrs',
          )
          source = assertReplace(
            source,
            "        swell ? 'fx-designation-swell' : '',",
            "        swell ? 'fx-designation-swell' : '',\n        landStack?.follower ? 'land-stack-follower' : '',",
            'CardSlot land-stack-follower class',
          )
          source = assertReplace(
            source,
            '      onMouseEnter={onHover ? (e) => onHover(card, e.currentTarget.getBoundingClientRect()) : undefined}\n      onMouseLeave={onHover ? () => onHover(null) : undefined}',
            '      onMouseEnter={onHover || landStack?.onEnter ? (e) => { onHover?.(card, e.currentTarget.getBoundingClientRect()); landStack?.onEnter?.() } : undefined}\n      onMouseLeave={onHover || landStack?.onLeave ? () => { onHover?.(null); landStack?.onLeave?.() } : undefined}',
            'CardSlot landStack hover',
          )
          source = assertReplace(
            source,
            '            draggable={false}\n            onError={tileArt ? () => setCropFailed(tileArt) : undefined}',
            '            draggable={false}\n            decoding="sync"\n            loading="eager"\n            onError={tileArt ? () => setCropFailed(tileArt) : undefined}',
            'CardSlot sync image decode',
          )
          source = assertReplace(
            source,
            `          style={{ animationDuration: \`\${PENDING_ACK_MS}ms\` }}
        />
      )}
    </div>
  )
}`,
            `          style={{ animationDuration: \`\${PENDING_ACK_MS}ms\` }}
        />
      )}
    </div>
  )
}, (prev, next) => (
  prev.cardId === next.cardId &&
  prev.card === next.card &&
  prev.onClick === next.onClick &&
  prev.onHover === next.onHover &&
  prev.isTarget === next.isTarget &&
  prev.isPlayable === next.isPlayable &&
  prev.isChosen === next.isChosen &&
  prev.ariaPressed === next.ariaPressed &&
  prev.tapped === next.tapped &&
  prev.attacking === next.attacking &&
  prev.blocking === next.blocking &&
  prev.faceDown === next.faceDown &&
  prev.className === next.className &&
  prev.style === next.style &&
  prev.showPt === next.showPt &&
  prev.showCounters === next.showCounters &&
  prev.showDamage === next.showDamage &&
  prev.compact === next.compact &&
  prev.showManaSource === next.showManaSource &&
  prev.keywordAura === next.keywordAura &&
  prev.demo === next.demo &&
  prev.landStack?.key === next.landStack?.key &&
  prev.landStack?.count === next.landStack?.count &&
  prev.landStack?.follower === next.landStack?.follower &&
  prev.landStack?.spreadOpen === next.landStack?.spreadOpen
))
export default CardSlot`,
            'CardSlot memo close',
          )
        }
        if (/[\\/]state[\\/]gateway\.ts$/.test(path)) {
          source = source.replace('void promise.finally(() => {', 'void promise.catch(() => {}).finally(() => {')
        }
        if (/[\\/]state[\\/]actions\.ts$/.test(path)) {
          source = source.replace("  await cmds.sendPlayerAction('CONCEDE', gameId)",
            "  const result = await cmds.sendPlayerAction('CONCEDE', gameId)\n  if (result.ok) showEmbeddedConcession(gameId)\n  return result")
          source = source.replace("      void cmds.sendPlayerAction('CONCEDE', gid)\n      void cmds.quitMatch(gid)",
            "      const result = await cmds.sendPlayerAction('CONCEDE', gid).catch(() => null)\n      if (result?.ok) showEmbeddedConcession(gid)\n      await cmds.quitMatch(gid).catch(() => null)\n      if (getState().gameEnd || getState().gameId !== gid) return")
          source += `
function showEmbeddedConcession(gameId: string) {
  const state = getState()
  if (state.gameId !== gameId && !(state.phase === 'lobby' && !state.gameId && state.gameEnd)) return
  const end = { ...state.gameEnd, won: false, embeddedConceded: true }
  setState({ gameEnd: end })
}
`
        }
        if (/[\\/]game[\\/]MulliganDialog\.tsx$/.test(path)) {
          source = "import { concedeGame } from '../state/store'\n" + source
          source = source.replace("cmds.sendPlayerAction('CONCEDE', prompt.gameId)", 'concedeGame(prompt.gameId)')
        }
        if (/[\\/]board[\\/]ArenaBoard\.tsx$/.test(path)) {
          source = "import { useStore } from '../state/store'\n" + source
          source = source.replace('  const { me, opps, isSpectator }', "  const v2 = useStore(state => state.settings.gameUi === 'v2')\n  const { me, opps, isSpectator }")
          source = source.replace('        showHand={isSpectator}', '        className={v2 ? "mana-arena-local" : undefined}\n        pileCards={v2}\n        showHand={isSpectator}')
        }
        if (/[\\/]board[\\/]BoardZone\.tsx$/.test(path)) {
          source = assertReplace(
            source,
            "import { useCallback, useEffect, useMemo, useState } from 'react'",
            "import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'",
            'BoardZone react imports',
          )
          source = "import PileOverlay from './PileOverlay'\nimport { useFieldMat, TokenPileLimit } from 'manateca-field-mats'\n" + source
          source = assertReplace(source, '  const gameCycle = useStore', '  const fieldMat = useFieldMat(player, gamePlayers)\n  const tokenPileLimit = useContext(TokenPileLimit)\n  const [inspectedTokenPile, setInspectedTokenPile] = useState<string | null>(null)\n  const [spreadLandStackKey, setSpreadLandStackKey] = useState<string | null>(null)\n  const onCardClickRef = useRef(onCardClick)\n  onCardClickRef.current = onCardClick\n  const clickHandlersRef = useRef(new Map<string, () => void>())\n  const getClickHandler = useCallback((id: string) => {\n    let fn = clickHandlersRef.current.get(id)\n    if (!fn) {\n      if (clickHandlersRef.current.size > 1500) clickHandlersRef.current.clear()\n      fn = () => onCardClickRef.current?.(id)\n      clickHandlersRef.current.set(id, fn)\n    }\n    return fn\n  }, [])\n  const gameCycle = useStore', 'BoardZone state hooks')
          source = assertReplace(
            source,
            '  const renderCardItem = (id: string, perm: PermanentView, isCreature: boolean, noPreview = false) => {',
            '  const renderCardItem = (id: string, perm: PermanentView, isCreature: boolean, noPreview = false, landStack?: { key: string; name: string; count: number; follower?: boolean; spreadOpen?: boolean; onEnter?: () => void; onLeave?: () => void }) => {',
            'BoardZone renderCardItem sig',
          )
          source = assertReplaceAll(
            source,
            'onClick={onCardClick ? () => onCardClick(id) : undefined}',
            'onClick={onCardClick ? getClickHandler(id) : undefined}',
            'BoardZone stable card click handlers',
          )
          source = assertReplace(
            source,
            `        showManaSource={showManaSource}
      />
    )
  }`,
            `        showManaSource={showManaSource}
        landStack={landStack}
      />
    )
  }`,
            'BoardZone renderCardItem landStack prop',
          )
          source = assertReplace(
            source,
            `  const { groups: tokenGroups, solos: otherSolos } = groupStackables(restOthers, 'other', { excludeIds: stackExcludedIds })
  const { groups: creatureTokenGroups, solos: creatureSolos } = groupStackables(creatures, 'creatures', { excludeIds: stackExcludedIds })`,
            `  const tokenExtraState = useCallback((id: string) => {
    const flags: string[] = []
    if (attackingSet.has(id)) flags.push('atk')
    if (blockingSet.has(id)) flags.push('blk')
    if (combatChosenSet.has(id)) flags.push('cchosen')
    else if (combatSelectableSet.has(id)) flags.push('csel')
    if (promptChosenSet.has(id)) flags.push('pchosen')
    else if (targetIds.has(id)) flags.push('tgt')
    if (playableIds.has(id)) flags.push('play')
    return flags.join(',')
  }, [attackingSet, blockingSet, combatChosenSet, combatSelectableSet, promptChosenSet, targetIds, playableIds])
  const { groups: tokenGroups, solos: otherSolos } = groupStackables(restOthers, 'other', { tokenPileLimit, extraState: tokenExtraState })
  const { groups: creatureTokenGroups, solos: creatureSolos } = groupStackables(creatures, 'creatures', { tokenPileLimit, extraState: tokenExtraState })
  const renderLandsWithSpread = (groups: StackGroup[], solos: [string, PermanentView][]) => {
    const out: React.ReactNode[] = []
    for (const group of groups) {
      const hasItems = group.items.length > 0
      for (let idx = 0; idx < group.items.length; idx++) {
        const [lid, lperm] = group.items[idx]
        out.push(renderCardItem(lid, lperm, false, false, {
          key: group.key,
          name: group.name,
          count: group.items.length,
          follower: idx > 0,
          spreadOpen: spreadLandStackKey === group.key,
          onEnter: () => setSpreadLandStackKey(group.key),
        }))
      }
      if (hasItems) {
        out.push(
          <span
            key={\`lsb-\${group.key}\`}
            className="land-stack-badge-anchor"
            data-badge-stack={group.key}
            data-land-name={group.name}
            data-count={group.items.length}
            data-badge-hidden={spreadLandStackKey === group.key ? '1' : undefined}
          >
            <span className="stack-group-badge land-group-badge">×{group.items.length}</span>
          </span>,
        )
      }
    }
    for (const [lid, lperm] of solos) {
      out.push(renderCardItem(lid, lperm, false, false, {
        onEnter: () => spreadLandStackKey !== null && setSpreadLandStackKey(null),
      } as { key: string; name: string; count: number; onEnter: () => void }))
    }
    return out
  }`,
            'BoardZone groupStackables and renderLandsWithSpread',
          )
          source = assertReplace(
            source,
            `              data-testid="lands-band"
              style={{ flexGrow: landSlots }}
            >
              {landGroups.map((group) => renderStackGroup(group, false))}
              {landSolos.map(([id, perm]) => renderCardItem(id, perm, false))}`,
            `              data-testid="lands-band"
              data-spread-land-stack={spreadLandStackKey || undefined}
              onMouseLeave={() => setSpreadLandStackKey(null)}
              style={{ flexGrow: landSlots }}
            >
              {renderLandsWithSpread(landGroups, landSolos)}`,
            'BoardZone lands-band spread',
          )
          source = assertReplace(
            source,
            `        <div ref={setPermanentsBand} className="bz-band oz-band pz-band permanents-band full-width">
          {landGroups.map((group) => renderStackGroup(group, false))}
          {tokenGroups.map((group) => renderStackGroup(group, false))}
          {landSolos.map(([id, perm]) => renderCardItem(id, perm, false))}`,
            `        <div ref={setPermanentsBand} className="bz-band oz-band pz-band permanents-band full-width" data-spread-land-stack={spreadLandStackKey || undefined} onMouseLeave={() => setSpreadLandStackKey(null)}>
          {renderLandsWithSpread(landGroups, landSolos)}
          {tokenGroups.map((group) => renderStackGroup(group, false))}`,
            'BoardZone permanents-band spread',
          )
          source = assertReplace(source, '  const creatureSlots =', '  const inspected = [...tokenGroups, ...creatureTokenGroups].find(group => group.key === inspectedTokenPile)\n  const creatureSlots =', 'BoardZone inspected pile')
          source = assertReplace(source, '  const renderStackGroup = (group: StackGroup, isCreature: boolean) => {',
            '  const renderStackGroup = (group: StackGroup, isCreature: boolean, followsFamily = false) => {', 'BoardZone renderStackGroup sig')
          source = assertReplace(
            source,
            `        name={group.name}
        count={group.items.length}
        cardIds={group.items.map(([id]) => id)}
        landName={isLand ? group.name : undefined}
        fanDelayMs={isLand ? 0 : TOKEN_PILE_FAN_DELAY_MS}
        onFanChange={
          isLand
            ? undefined
            : (fanned) => {
                if (fanned) onCardHover?.(null)
                setFannedTokenPile((current) => (fanned ? group.key : current === group.key ? null : current))
              }
        }
      >
        {group.items.map(([id, perm]) => renderCardItem(id, perm, isCreature, noPreview))}`,
            `        followsFamily={followsFamily}
        onInspect={!isLand ? () => setInspectedTokenPile(group.key) : undefined}
        name={group.name}
        count={group.items.length}
        cardIds={group.items.map(([id]) => id)}
        landName={isLand ? group.name : undefined}
        fanDelayMs={isLand ? 0 : group.items.length > 5 ? -1 : TOKEN_PILE_FAN_DELAY_MS}
        onFanChange={
          isLand || group.items.length > 5
            ? undefined
            : (fanned) => {
                if (fanned) onCardHover?.(null)
                setFannedTokenPile((current) => (fanned ? group.key : current === group.key ? null : current))
              }
        }
      >
        {((!isLand && group.items.length > 3 && fannedTokenPile !== group.key)
          ? group.items.slice(-2)
          : group.items
        ).map(([id, perm], vIdx, arr) => renderCardItem(id, perm, isCreature, noPreview || vIdx < arr.length - 1))}`,
            'BoardZone renderStackGroup body',
          )
          const withinFamily = (groups) =>
            `${groups}.map((group, index) => renderStackGroup(group, ${groups === 'creatureTokenGroups'}, index > 0 && group.familyKey === ${groups}[index - 1].familyKey))`
          source = assertReplaceAll(source, 'tokenGroups.map((group) => renderStackGroup(group, false))', withinFamily('tokenGroups'), 'BoardZone tokenGroups withinFamily')
          source = assertReplaceAll(source, 'creatureTokenGroups.map((group) => renderStackGroup(group, true))', withinFamily('creatureTokenGroups'), 'BoardZone creatureTokenGroups withinFamily')
          source = assertReplace(source, '      {handViewerOpen && (', `      {inspected && <PileOverlay title={inspected.name} cards={Object.fromEntries(inspected.items)} onClose={() => setInspectedTokenPile(null)}
        playableIds={new Set([...playableIds, ...combatSelectableSet])}
        onPlayCard={onCardClick}
        targetIds={targetIds}
        onTargetClick={onCardClick}
        chosenIds={new Set([...combatChosenSet, ...promptChosenSet])}
        isTokenPile={true}
        onInspectItem={id => { const item = inspected.items.find(([cid]) => cid === id)?.[1]; if (item) setState({ inspectedCard: item }) }} />}
      {handViewerOpen && (`, 'BoardZone inspected PileOverlay')
          const fieldRoot = '\n      data-player-id={player.playerId}\n      data-player-name={player.name}'
          if (!source.includes(fieldRoot)) throw new Error('Nexus battlefield root not found')
          source = source.replace(fieldRoot, '\n      data-field-mat={fieldMat.preset}\n      data-field-slot={fieldMat.slot}' + fieldRoot)
          source = assertReplace(source, "        '--zone-card-w':", "        ...fieldMat.style,\n        '--zone-card-w':", 'BoardZone fieldMat style')
          source = assertReplace(source, '      {isDefeated && (', `      {fieldMat.legacy !== 'classic' && <div className="playmat-layer mana-field-legacy" data-playmat={fieldMat.legacy} style={fieldMat.legacyStyle} aria-hidden="true" />}
      {isDefeated && (`, 'BoardZone fieldMat legacy')
          source = assertReplace(
            source,
            '{isTop ? [statusRow, permanentsRow, creaturesRow] : [creaturesRow, permanentsRow, statusRow]}\n      {pileCorner}',
            `{isTop ? [statusRow, permanentsRow, creaturesRow] : [creaturesRow, permanentsRow,
        className === 'mana-arena-local' ? <div key="local-dock" className="mana-seat-dock">{statusRow}{pileCorner}</div> : statusRow]}
      {className !== 'mana-arena-local' && pileCorner}`,
            'BoardZone local dock',
          )
        }
        if (/[\\/]board[\\/]stackGroups\.ts$/.test(path)) {
          source = assertReplace(source, '  key: string\n', '  key: string\n  familyKey?: string\n', 'stackGroups familyKey')
          source = assertReplace(source, 'export interface GroupStackablesOpts {\n  excludeIds?: Set<string>\n}',
            'export interface GroupStackablesOpts {\n  excludeIds?: Set<string>\n  tokenPileLimit?: number\n  extraState?: (id: string, perm: PermanentView) => string\n}', 'stackGroups GroupStackablesOpts')
          source = assertReplace(
            source,
            `export function stackGroupKeyOf(
  id: string,
  perm: PermanentView,
  kind: 'creatures' | 'lands' | 'other',
  excludeIds?: Set<string>,
): { key: string; name: string; groupKind: StackGroupKind } | null {
  const name = perm.name || 'Card'
  if (excludeIds?.has(id)) return null
  if (kind === 'lands') {
    return { key: \`land:\${name}:\${tappedFlag(perm)}\`, name, groupKind: 'land' }
  }
  if (!isTokenCard(perm)) return null
  if (hasAlteredFace(perm)) return null
  if (hasCounters(perm)) return null
  if ((perm.damage ?? 0) > 0) return null
  if (kind === 'other') {
    return { key: \`token:\${name}:\${tappedFlag(perm)}\`, name, groupKind: 'token' }
  }
  if (perm.mutated === true) return null
  const pt = \`\${perm.power ?? ''}/\${perm.toughness ?? ''}\`
  return { key: \`ctoken:\${name}:\${tappedFlag(perm)}:\${pt}\`, name, groupKind: 'creature-token' }
}`,
            `export function stackGroupKeyOf(
  id: string,
  perm: PermanentView,
  kind: 'creatures' | 'lands' | 'other',
  excludeIds?: Set<string>,
  extraState?: string,
): { key: string; name: string; groupKind: StackGroupKind } | null {
  const name = perm.name || 'Card'
  if (excludeIds?.has(id)) return null
  if (kind === 'lands') {
    return { key: \`land:\${name}:\${tappedFlag(perm)}\`, name, groupKind: 'land' }
  }
  if (!isTokenCard(perm)) return null
  if (perm.attachments?.length || perm.attachedTo || perm.attachedToPermanent || perm.mutated || perm.flipped || (perm as { transformed?: boolean }).transformed || perm.phasedIn === false) return null
  if (hasAlteredFace(perm)) return null
  const countersKey = (perm.counters ?? [])
    .filter((c) => (c?.count ?? 0) > 0)
    .map((c) => \`\${c.name}:\${c.count}\`)
    .sort()
  const state = JSON.stringify([
    Boolean(perm.copy),
    perm.summoningSickness === true,
    perm.damage ?? 0,
    countersKey,
    perm.expansionSetCode ?? '',
    perm.cardNumber ?? '',
    perm.rules,
    perm.cardTypes,
    perm.subTypes,
    perm.superTypes,
    perm.color,
    perm.controllerId,
    perm.nameOwner,
    extraState ?? '',
  ])
  if (kind === 'other') {
    return { key: \`token:\${name}:\${tappedFlag(perm)}:\${state}\`, name, groupKind: 'token' }
  }
  const pt = \`\${perm.power ?? ''}/\${perm.toughness ?? ''}\`
  return { key: \`ctoken:\${name}:\${tappedFlag(perm)}:\${pt}:\${state}\`, name, groupKind: 'creature-token' }
}`,
            'stackGroups stackGroupKeyOf',
          )
          source = assertReplace(source, 'function chunkPile(group: StackGroup)', 'function chunkPile(group: StackGroup, limit: number)', 'stackGroups chunkPile sig')
          source = assertReplace(source, 'chunks.push({ ...group, key:', 'chunks.push({ ...group, familyKey: group.key, key:', 'stackGroups chunkPile familyKey')
          source = source.replace(/TOKEN_PILE_MAX(?=\)|\]|;|\s)/g, (value, index) => index < source.indexOf('function chunkPile') ? value : 'limit')
          source = assertReplace(
            source,
            '    const slot = stackGroupKeyOf(id, perm, kind, opts.excludeIds)',
            '    const slot = stackGroupKeyOf(id, perm, kind, opts.excludeIds, opts.extraState?.(id, perm))',
            'stackGroups pass extraState',
          )
          source = assertReplace(source, '.flatMap(chunkPile)', ".flatMap(group => chunkPile(group, group.kind === 'land' ? TOKEN_PILE_MAX : opts.tokenPileLimit ?? 100))", 'stackGroups chunkPile limit 100')
        }
        if (/[\\/]board[\\/]StackPile\.tsx$/.test(path)) {
          source = assertReplace(source, '  onFanChange?:', '  followsFamily?: boolean\n  onInspect?: () => void\n  onFanChange?:', 'StackPile props')
          source = assertReplace(source, 'onFanChange, children', 'onFanChange, onInspect, followsFamily, children', 'StackPile destructure')
          source = assertReplace(
            source,
            '      data-count={count}',
            '      data-follows-family={followsFamily || undefined}\n      data-count={count}\n      data-inspect-pile={onInspect ? true : undefined}',
            'StackPile attrs',
          )
          source = assertReplace(
            source,
            `      onPointerEnter={(e) => {
        const pile = e.currentTarget`,
            `      onPointerEnter={(e) => {
        if (fanDelayMs < 0) return
        const pile = e.currentTarget`,
            'StackPile skip fan for large piles',
          )
          source = assertReplace(
            source,
            '<span className="stack-group-badge land-group-badge">×{count}</span>',
            '{onInspect ? <button type="button" className="stack-group-badge land-group-badge" data-testid="token-pile-badge" onClick={(e) => { e.stopPropagation(); onInspect() }} aria-label={`${name} (×${count})`}>×{count}</button> : <span className="stack-group-badge land-group-badge">×{count}</span>}',
            'StackPile clickable badge',
          )
        }
        if (/[\\/]board[\\/]PileOverlay\.tsx$/.test(path)) {
          source = assertReplace(
            source,
            '  onTargetClick?: (id: string) => void\n  isLibrary?: boolean',
            '  onTargetClick?: (id: string) => void\n  chosenIds?: Set<string>\n  onInspectItem?: (id: string) => void\n  isLibrary?: boolean\n  isTokenPile?: boolean',
            'PileOverlay props',
          )
          source = assertReplace(
            source,
            '  onTargetClick,\n  isLibrary = false,',
            '  onTargetClick,\n  chosenIds,\n  onInspectItem,\n  isLibrary = false,\n  isTokenPile = false,',
            'PileOverlay destructure',
          )
          source = assertReplace(
            source,
            '  const targetSet = useMemo(() => targetIds ?? new Set<string>(), [targetIds])',
            '  const targetSet = useMemo(() => targetIds ?? new Set<string>(), [targetIds])\n  const chosenSet = useMemo(() => chosenIds ?? new Set<string>(), [chosenIds])',
            'PileOverlay chosenSet',
          )
          source = assertReplace(
            source,
            `            const isPlayableCard = playableSet.has(id)
            const isTargetCard = targetSet.has(id)
            const cardOnClick = isPlayableCard && onPlayCard
              ? () => onPlayCard(id)
              : isTargetCard && onTargetClick
                ? () => onTargetClick(id)
                : undefined`,
            `            const perm = card as PermanentView
            const isPlayableCard = playableSet.has(id)
            const isTargetCard = targetSet.has(id)
            const isChosenCard = chosenSet.has(id)
            const cardOnClick = isTargetCard && onTargetClick
              ? () => onTargetClick(id)
              : (isPlayableCard || isChosenCard) && onPlayCard
                ? () => onPlayCard(id)
                : onInspectItem
                  ? () => onInspectItem(id)
                  : undefined`,
            'PileOverlay cardOnClick',
          )
          source = assertReplace(
            source,
            `                {isLibrary && (
                  <div className={\`pile-position-badge \${isTop ? 'top-badge' : ''} \${isRevealed ? 'revealed-badge' : ''}\`}>
                    {isTop ? (<><Icon name="star" size={10} /> #1 {t('board', 'pile_top')}</>) : \`#\${index + 1}\`}
                    {isRevealed && <span className="revealed-icon"><Icon name="eye" size={10} /></span>}
                  </div>
                )}
                <CardSlot
                  cardId={id}
                  card={card}
                  faceDown={card.faceDown === true}
                  className="pile-card"
                  isPlayable={isPlayableCard}
                  isTarget={isTargetCard}
                  onClick={cardOnClick}
                  onHover={handleCardHover}
                />`,
            `                {isLibrary && (
                  <div className={\`pile-position-badge \${isTop ? 'top-badge' : ''} \${isRevealed ? 'revealed-badge' : ''}\`}>
                    {isTop ? (<><Icon name="star" size={10} /> #1 {t('board', 'pile_top')}</>) : \`#\${index + 1}\`}
                    {isRevealed && <span className="revealed-icon"><Icon name="eye" size={10} /></span>}
                  </div>
                )}
                {isTokenPile && (
                  <div className={\`pile-position-badge token-index-badge\${perm.tapped ? ' is-tapped' : ''}\`} data-testid={\`token-pile-item-\${index + 1}\`}>
                    <span>#{index + 1}</span>
                    {perm.tapped && <span> · TAP</span>}
                    {perm.summoningSickness && <span> · Debolezza</span>}
                    {onInspectItem && (
                      <button
                        type="button"
                        className="pile-inspect-item-btn"
                        aria-label={card.name}
                        onClick={(e) => { e.stopPropagation(); onInspectItem(id) }}
                      >
                        <Icon name="eye" size={10} />
                      </button>
                    )}
                  </div>
                )}
                <CardSlot
                  cardId={id}
                  card={card}
                  faceDown={card.faceDown === true}
                  className="pile-card"
                  isPlayable={isPlayableCard}
                  isTarget={isTargetCard}
                  isChosen={isChosenCard}
                  tapped={isTokenPile && perm.tapped === true}
                  showPt={isTokenPile}
                  showCounters={isTokenPile}
                  showDamage={isTokenPile}
                  onClick={cardOnClick}
                  onHover={handleCardHover}
                />`,
            'PileOverlay CardSlot render',
          )
        }
        if (/[\\/]state[\\/]events[\\/]game\.ts$/.test(path)) {
          source = source.replace('const syntheticEnd: GameEndInfo', 'const syntheticEnd: GameEndInfo & { embeddedUnknown?: boolean }')
          source = source.replace("  soundManager.play(won ? 'victory' : 'defeat', 'game')",
            "  if (typeof d === 'object' && d?.winnerName && me) soundManager.play(won ? 'victory' : 'defeat', 'game')")
          source = source.replace('      won: false,\n      matchView:', '      won,\n      embeddedUnknown: typeof d !== "object" || !d?.winnerName,\n      matchView:')
          source = source.replace('  const end = (data ?? {}) as GameEndInfo',
            '  const previous = getState().gameEnd as (GameEndInfo & { embeddedConceded?: boolean }) | null\n  const end = { ...(data ?? {}) as GameEndInfo, embeddedConceded: previous?.embeddedConceded }')
        }
        if (/[\\/]board[\\/]HandBar\.tsx$/.test(path)) {
          source = source.replace("'.pz-bottom-row, [data-testid=", "'.mana-seat-dock, .pz-bottom-row, [data-testid=")
          source = source.replace("select: '.resource-bar.my", "select: '.mana-seat-dock .pile-card--library, .resource-bar.my")
          // The embedded hand shows the full card. Reserve its full height so
          // the lands row remains reachable by pointer during mana prompts.
          source = source.replace('    handRestHeight,\n', '')
          source = source.replace(/const restH = handRestHeight[^\n]+/,
            'const restH = entries.length ? cardW * HAND_CARD_ASPECT + 20 : 0')
        }
        if (/[\\/]board[\\/]useBoardPresenter\.ts$/.test(path)) {
          source = source.replace('if (card && rect && opts?.fromHand)',
            'if (card && rect && opts?.fromHand && !boardRef.current?.querySelector(".mulligan-bar"))')
        }
        if (/[\\/]game[\\/]useOverlayGutters\.ts$/.test(path)) {
          source = source.replace('.zone-bottom .pz-bottom-row\'', '.zone-bottom :is(.mana-seat-dock, .pz-bottom-row)\'')
        }
        if (/[\\/]cards[\\/]cardImages\.ts$/.test(path)) {
          const loadArtwork = 'let url = await load(key).catch(() => null)'
          if (!source.includes(loadArtwork)) throw new Error('Unexpected Nexus artwork loader')
          source = "import { findEmbeddedLocalizedPrinting } from './scryfallCards'\n" + source
          source = source.replace('return memory.get(key) ?? null', "return memory.get(getCardLanguage() + '|' + key) ?? null")
          source = source.replace('async function load(key: string)', 'async function load(key: string, lang = getCardLanguage())')
          source = source.replace('await tryFetch(key)', 'await tryFetch(key, lang)')
          source = source.replace('function candidateUrls(key: string)', 'function candidateUrls(key: string, cardLang: string)')
          source = source.replace('  const cardLang = getCardLanguage()\n', '')
          source = source.replace(/  data\?: \{[\s\S]*?  \}\[\]/, '  data?: ScryfallImagePayload[]\n  oracle_id?: string\n  lang?: string')
          source = source.replace('async function tryFetch(key: string)', 'async function tryFetch(key: string, lang: string)')
          source = source.replace('  const urls = candidateUrls(key)', '  const urls = candidateUrls(key, lang)')
          source = source.replace('const data = await scryfallJson<ScryfallImagePayload>', 'const payload = await scryfallJson<ScryfallImagePayload>')
          source = source.replace('      if (!data) {', '      if (!payload) {')
          source = source.replace(loadArtwork, `const artworkKey = embeddedArtworkKey(key, lang)
    const stored = await readEmbeddedArtwork(artworkKey)
    let url = stored ?? await load(key, lang).catch(() => null)`)
          source = source.replace('await load(fallbackKey)', 'await load(fallbackKey, lang)')
          const imageLoadStart = source.indexOf('export async function awaitImageUrl')
          const imageLoadEnd = source.indexOf('\n/**', imageLoadStart)
          source = source.slice(0, imageLoadStart) + source.slice(imageLoadStart, imageLoadEnd)
            .replace('  if (!key) return null', "  if (!key) return null\n  const lang = getCardLanguage()\n  const cacheKey = lang + '|' + key")
            .replace(/(memory\.get|inflight\.(?:get|set|delete)|remember)\(key\b/g, '$1(cacheKey') + source.slice(imageLoadEnd)
          source = source.replace('const img = new Image()', 'if (!stored) url = await persistEmbeddedArtwork(artworkKey, url)\n        const img = new Image()')
          // Each face passes through awaitImageUrl, even when its metadata is already cached.
          source = source.replace(/      \/\/ Cache double-faced[\s\S]*?(?=      const searchFirst)/,
            '      const data = await alternateLocalizedArtwork(payload, lang, isBack)\n      const faces = data.card_faces || data.data?.[0]?.card_faces\n\n')
          source += '\n' + artworkCache
        }
        if (/[\\/]cards[\\/]useCardImageUrl\.ts$/.test(path)) {
          source = "import { useTranslation } from '../i18n'\nimport { useArtPreferenceChanges } from './artPreferences'\n" + source
          source = source.replace('  const customArt =', '  useArtPreferenceChanges()\n  const customArt =')
          source = source.replace('  const customArt =', '  const { cardLang } = useTranslation()\n  const customArt =')
          source = source.replace('  const [resolved', "  const localeKey = key ? cardLang + '|' + key : null\n  const [resolved")
          source = source.replaceAll('{ key, url', '{ key: localeKey, url')
          source = source.replaceAll('.key === key', '.key === localeKey')
          source = source.replace('}, [key])', '}, [key, localeKey])')
        }
        if (/[\\/]cards[\\/]artPreferences\.ts$/.test(path)) {
          source = "import { useSyncExternalStore } from 'react'\n" + source
          source = source.replace('    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))\n  } catch {}',
            '    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))\n  } catch {}\n  revision++\n  listeners.forEach(listener => listener())')
          source += `
let revision = 0
const listeners = new Set<() => void>()
function subscribePreference(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useArtPreferenceChanges() {
  useSyncExternalStore(subscribePreference, () => revision)
}
`
        }
        if (/[\\/]decks[\\/]CardPrintingsModal\.tsx$/.test(path)) {
          source = "import { fetchCardJson } from '../cards/scryfallCards'\n" + source
          source = source.replace('  const { t } = useTranslation()', '  const { t, cardLang } = useTranslation()')
          source = source.replace('  id: string\n', '  id: string\n  lang: string\n')
          source = source.replace('    id: item.id,', "    id: item.id,\n    lang: (item as { lang?: string }).lang ?? 'en',")
          const lookupStart = source.indexOf('    const url = `https://api.scryfall.com/cards/search')
          const lookupEnd = source.indexOf('      .then((json)', lookupStart)
          if (lookupStart < 0 || lookupEnd < 0) throw new Error('Unexpected Nexus printings query')
          source = source.slice(0, lookupStart) + `
    void findDuelsPrintings(cardName, currentSet, currentNumber, cardLang)
` + source.slice(lookupEnd)
          source = source.replace('}, [cardName, t])', '}, [cardName, currentSet, currentNumber, cardLang, t])')
          source = source.replace('{p.set} #{p.collectorNumber}</span>', '{p.set} #{p.collectorNumber} · {p.lang.toUpperCase()}</span>')
          source += `
async function findDuelsPrintings(name: string, setCode: string, cardNumber: string, preferred: string) {
  const card = await fetchCardJson({ cardName: name, setCode, cardNumber }, { fallbackToName: true, urgent: true })
  const identity = card?.oracle_id && /^[0-9a-f-]{36}$/i.test(card.oracle_id)
    ? 'oracleid:' + card.oracle_id : '!"' + (card?.name ?? name).replaceAll('"', '') + '"'
  for (const lang of preferred === 'it' ? ['it', 'en'] : ['en']) {
    const query = encodeURIComponent(identity + ' lang:' + lang + ' include:extras')
    let next = 'https://api.scryfall.com/cards/search?q=' + query + '&unique=prints&order=released&dir=desc'
    const data = []
    for (let page = 0; next && page < 5; page++) {
      const response = await scryfallFetch(next, { urgent: page === 0 })
      if (response.status === 404 && page === 0) break
      if (!response.ok) throw new Error('Scryfall (' + response.status + ')')
      const result = await response.json()
      data.push(...(result.data ?? []).filter((printing: { lang?: string }) => printing.lang === lang))
      next = result.has_more && typeof result.next_page === 'string' &&
        result.next_page.startsWith('https://api.scryfall.com/cards/search?') ? result.next_page : ''
    }
    if (data.length) return { data }
  }
  return { data: [] }
}
`
        }
        if (/[\\/]cards[\\/]scryfallCards\.ts$/.test(path)) {
          source = source.replace('  id?: string', '  id?: string\n  oracle_id?: string')
          source += `
export async function findEmbeddedLocalizedPrinting<T extends ScryfallCardJson>(
  card: T, lang: string, matches: (edition: T) => boolean,
): Promise<T | null> {
  if (card.lang === lang && matches(card)) return card
  if (lang !== 'it' || !card.oracle_id || !/^[0-9a-f-]{36}$/i.test(card.oracle_id)) return null
  const query = encodeURIComponent(\`oracleid:\${card.oracle_id} lang:\${lang} include:extras\`)
  const list = await scryfallJson<{ data?: T[] }>(
    \`https://api.scryfall.com/cards/search?q=\${query}&unique=prints\`, { persist: true },
  )
  return list?.data?.find(edition => edition.lang === lang && edition.oracle_id === card.oracle_id && matches(edition)) ?? null
}
`
        }
        if (/[\\/]cards[\\/]cardLocalization\.ts$/.test(path)) {
          source = source.replace('localizedPrintingJsonUrl, type', 'findEmbeddedLocalizedPrinting, localizedPrintingJsonUrl, type')
          source = source.replace("const TEXT_STORAGE_PREFIX = 'nexus_loc_text_'", "const TEXT_STORAGE_PREFIX = 'manateca_duels_printed_text_v2_'")
          source = source.replace('  rules?: string[]', '  rules?: string[]\n  oracleRules?: string[]')
          source = source.replaceAll('await scryfallJson<ScryfallCardJson>(localizedPrintingJsonUrl(set, num, lang), { persist: true })',
            'await embeddedTextPrinting(set, num, lang, cleanName)')
          // A failed known printing must not resolve to a different card via name.
          source = source.replaceAll('        } catch {}\n      }\n\n      const escaped', '        } catch {}\n        return null\n      }\n\n      const escaped')
          source = source.replace('faceMatch?.printed_name || data.printed_name || data.name', 'faceMatch?.printed_name || data.printed_name')
          source = source.replace("typeof src.printed_text === 'string' ? src.printed_text : typeof src.oracle_text === 'string' ? src.oracle_text : ''",
            "typeof src.printed_text === 'string' ? src.printed_text : ''")
          source = source.replace('return { name, typeLine, rules: rules.length > 0 ? rules : undefined }',
            "return { name, typeLine, rules: rules.length > 0 ? rules : undefined, oracleRules: src.oracle_text?.split('\\n') }")
          source += `
async function embeddedTextPrinting(set: string, num: string, lang: string, name: string) {
  const matches = (card: ScryfallCardJson) => {
    const face = card.card_faces?.find(value => sameName(value, name)) ?? card
    return Boolean(face.printed_name || face.printed_type_line || face.printed_text)
  }
  const exact = await scryfallJson<ScryfallCardJson>(localizedPrintingJsonUrl(set, num, lang), { persist: true })
  if (exact?.lang === lang && matches(exact)) return exact
  const identity = exact?.oracle_id ? exact : await scryfallJson<ScryfallCardJson>(
    localizedPrintingJsonUrl(set, num, 'en'), { persist: true },
  )
  return identity ? findEmbeddedLocalizedPrinting(identity, lang, matches) : null
}
`
        }
        if (/[\\/]board[\\/]CardInspector\.tsx$/.test(path)) {
          source = source.replace("{t('dialogs', 'card_inspect_localized')}", 'Testo della stampa italiana · può differire dall’Oracle')
          source = source.replace('          </div>\n          <footer className="card-inspector-foot">',
            `            {text?.rules?.length && (
              <details className="card-inspector-section">
                <summary>{text.oracleRules?.length ? 'Oracle (EN)' : 'Testo del motore (EN)'}</summary>
                {(text.oracleRules ?? engineRules).map((rule, index) => <p key={index}><FormattedText text={rule} /></p>)}
              </details>
            )}
          </div>
          <footer className="card-inspector-foot">`)
        }
        if (/[\\/]game[\\/]feedback[\\/]parse\.ts$/.test(path)) {
          source = assertReplace(
            source,
            `      const sortRank = choiceSortRank(asRecord(choice.sortData))
      if (sortRank) {
        choices = [...choices].sort((a, b) => (sortRank(a) ?? Number.MAX_SAFE_INTEGER) - (sortRank(b) ?? Number.MAX_SAFE_INTEGER))
      }
      return prompt(method, gameId, t('game', 'choose_option'), stringValue(choice.message) ?? message, 'string', choices, bounds,
        undefined, undefined, choice.required !== false, subMessageOf(choice), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        choiceHints(asRecord(choice.hintData)), choice.specialEnabled === true, choice.searchEnabled !== false)`,
            `      const rawChoiceMsg = stringValue(choice.message) ?? message
      const hints: Record<string, string> = { ...(choiceHints(asRecord(choice.hintData)) ?? {}) }
      const isReplacementOrder = /^Choose replacement effect to resolve first\\.?$/i.test(rawChoiceMsg.trim())
      const isTappedEff = (txt: string) => /\\benters?(?:\\s+the\\s+battlefield)?\\s+tapped\\b/i.test(txt)
      const isUntappedEff = (txt: string) => /\\benter(?:s)?(?:\\s+the\\s+battlefield)?\\s+untapped\\b/i.test(txt)
      if (isReplacementOrder && choices.some(c => isTappedEff(c.label)) && choices.some(c => isUntappedEff(c.label))) {
        choices = [...choices].sort((a, b) => {
          const rank = (o: FeedbackOption) => (isTappedEff(o.label) ? 0 : isUntappedEff(o.label) ? 1 : 2)
          return rank(a) - rank(b)
        })
        for (const opt of choices) {
          if (isTappedEff(opt.label)) {
            hints[opt.id] = 'CR 616.1 -> Si applica per primo; poi entra STAPpata (Consigliato)'
            hints[opt.value] = hints[opt.id]
          } else if (isUntappedEff(opt.label)) {
            hints[opt.id] = 'CR 616.1 -> Si applica per primo; poi l\\'effetto della terra la fa entrare TAPpata'
            hints[opt.value] = hints[opt.id]
          }
        }
      } else {
        const sortRank = choiceSortRank(asRecord(choice.sortData))
        if (sortRank) {
          choices = [...choices].sort((a, b) => (sortRank(a) ?? Number.MAX_SAFE_INTEGER) - (sortRank(b) ?? Number.MAX_SAFE_INTEGER))
        }
      }
      return prompt(method, gameId, isReplacementOrder ? 'Ordine effetti di sostituzione' : t('game', 'choose_option'), rawChoiceMsg, 'string', choices, bounds,
        undefined, undefined, choice.required !== false, subMessageOf(choice), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        Object.keys(hints).length > 0 ? hints : undefined, isReplacementOrder ? false : choice.specialEnabled === true, choice.searchEnabled !== false)`,
            'parse.ts replacement effect ordering CR 616.1',
          )
        }
        if (/[\\/]game[\\/]serverMessageTranslation\.ts$/.test(path)) {
          source = assertReplace(
            source,
            `  if (/^Click\\s+your\\s+mana\\s+sources/i.test(plain)) {`,
            `  if (/^Choose\\s+replacement\\s+effect\\s+to\\s+resolve\\s+first\\.?$/i.test(plain)) {
    return 'Scegli quale effetto applicare per primo (CR 616.1: l\\'ultimo effetto applicato determina se entra STAPpata o TAPpata).'
  }
  if (/^Click\\s+your\\s+mana\\s+sources/i.test(plain)) {`,
            'serverMessageTranslation replacement order',
          )
        }
        if (/[\\/]game[\\/]feedbackModes[\\/]GenericDialog\.tsx$/.test(path)) {
          source = assertReplace(
            source,
            `                {filteredStringOptions.map((option, idx) => (
                  <button type="button"
                    key={option.id}
                    className="feedback-choice-card"
                    disabled={busy}
                    title={prompt.choiceHints?.[option.id] ?? prompt.choiceHints?.[option.value]}
                    aria-keyshortcuts={idx < 9 ? String(idx + 1) : undefined}
                    onClick={() => sendChoice(option.value)}
                  >
                    <span className="choice-number">{idx + 1}</span>
                    <span className="choice-text"><FormattedText text={localizeOptionLabel(option.label, dynamicT(t))} /></span>
                  </button>
                ))}`,
            `                {filteredStringOptions.map((option, idx) => {
                  const hint = prompt.choiceHints?.[option.id] ?? prompt.choiceHints?.[option.value]
                  return (
                  <button type="button"
                    key={option.id}
                    className={\`feedback-choice-card\${hint ? ' has-choice-hint' : ''}\`}
                    disabled={busy}
                    title={hint}
                    aria-keyshortcuts={idx < 9 ? String(idx + 1) : undefined}
                    onClick={() => sendChoice(option.value)}
                  >
                    <span className="choice-number">{idx + 1}</span>
                    <span className="choice-body">
                      <span className="choice-text"><FormattedText text={localizeOptionLabel(option.label, dynamicT(t))} /></span>
                      {hint && <span className="choice-hint-sub" data-testid="choice-outcome-hint">{hint}</span>}
                    </span>
                  </button>
                  )
                })}`,
            'GenericDialog choiceHints visible subtitle',
          )
        }
        if (/[\\/]state[\\/]events[\\/]prompts\.ts$/.test(path)) {
          source = assertReplace(
            source,
            "  if (!gameId || feedback.mode !== 'string' || !feedback.choiceSpecial) return false",
            "  if (!gameId || feedback.mode !== 'string' || !feedback.choiceSpecial) return false\n  if (/choose\\s+replacement\\s+effect\\s+to\\s+resolve\\s+first/i.test(feedback.message)) return false",
            'prompts applyChoiceMemory replacement safety',
          )
        }
        if (/[\\/]game[\\/]topCardPeek\.ts$/.test(path)) {
          source = assertReplace(
            source,
            "import { awaitCardMeta, peekCardMeta } from '../cards/cardImages'",
            "import { awaitCardMeta, peekCardMeta, type ScryfallCardInfo } from '../cards/cardImages'",
            'topCardPeek ScryfallCardInfo import',
          )
          source = assertReplace(
            source,
            `function displayNameOf(card: CardView): string | null {
  const raw = (card.displayName || card.name || '').trim()
  if (raw && raw !== '?') return raw
  return peekCardMeta(card.expansionSetCode, card.cardNumber)?.name ?? null
}`,
            `function enrichPeekCard(card: CardView, meta: ScryfallCardInfo | null | undefined): CardView {
  if (!meta) return card
  const next: CardView = { ...card }
  if (meta.name && (!next.name || next.name === '?')) next.name = meta.name
  if (meta.manaCost && !next.manaCost) next.manaCost = meta.manaCost
  if (meta.power != null && next.power == null) next.power = meta.power
  if (meta.toughness != null && next.toughness == null) next.toughness = meta.toughness
  if (meta.typeLine && (!next.cardTypes || next.cardTypes.length === 0)) {
    const [left, right] = meta.typeLine.split('—').map((s) => s.trim())
    const knownSupers = new Set(['Basic', 'Legendary', 'Snow', 'World', 'Ongoing'])
    const words = (left || '').split(/\\s+/).filter(Boolean)
    const superTypes = words.filter((w) => knownSupers.has(w))
    const cardTypes = words.filter((w) => !knownSupers.has(w))
    if (superTypes.length > 0 && (!next.superTypes || next.superTypes.length === 0)) next.superTypes = superTypes
    if (cardTypes.length > 0) next.cardTypes = cardTypes
    if (right && (!next.subTypes || next.subTypes.length === 0)) next.subTypes = right.split(/\\s+/).filter(Boolean)
  }
  return next
}

function displayNameOf(card: CardView): string | null {
  const raw = (card.displayName || card.name || '').trim()
  if (raw && raw !== '?') return raw
  return peekCardMeta(card.expansionSetCode, card.cardNumber)?.name ?? null
}`,
            'topCardPeek enrichPeekCard helper',
          )
          source = assertReplace(
            source,
            `  const name = displayNameOf(card)
  return {
    gameId: id,
    playerId: me.playerId,
    card: name && name !== card.name ? { ...card, name } : card,
    name,
    libraryCount,
  }`,
            `  const cachedMeta = peekCardMeta(card.expansionSetCode, card.cardNumber)
  const enriched = enrichPeekCard(card, cachedMeta)
  const name = displayNameOf(enriched)
  return {
    gameId: id,
    playerId: me.playerId,
    card: name && name !== enriched.name ? { ...enriched, name } : enriched,
    name,
    libraryCount,
  }`,
            'topCardPeek fold enriched',
          )
          source = assertReplace(
            source,
            `    const current = snapshot
    if (!current || current.name) return
    if (current.gameId !== peek.gameId || current.card.id !== peek.card.id) return
    snapshot = { ...current, name, card: { ...current.card, name } }`,
            `    const current = snapshot
    if (!current) return
    if (current.gameId !== peek.gameId || current.card.id !== peek.card.id) return
    const nextCard = enrichPeekCard(current.card, meta)
    snapshot = { ...current, name: current.name ?? name, card: nextCard }`,
            'topCardPeek async enrich',
          )
        }
        if (/[\\/]board[\\/]crossZone\.ts$/.test(path)) {
          source = assertReplace(
            source,
            "import type { CardView, GameView, PlayerView } from '../net/types'",
            "import type { CardView, GameView, PlayerView } from '../net/types'\nimport { peekCardMeta } from '../cards/cardImages'\nimport { TOP_CARD_PEEK_NAME } from '../game/topCardPeek'",
            'crossZone topCardPeek import',
          )
          source = assertReplace(
            source,
            `    if (me.topCard) {
      const top = me.topCard
      const topId = top.parentId ?? top.id
      if ((topId ?? top.name) === id) return { card: top, zone: 'library' }
    }`,
            `    if (me.topCard) {
      const top = me.topCard
      const topId = top.parentId ?? top.id
      if ((topId ?? top.name) === id) return { card: top, zone: 'library' }
    }
    if (me.controlled) {
      for (const looked of game.lookedAt ?? []) {
        const zoneName = looked.name === TOP_CARD_PEEK_NAME ? 'library' : null
        if (!zoneName) continue
        for (const c of Object.values(looked.cards ?? {})) {
          const cid = c.parentId ?? c.id
          if (cid === id || c.id === id) {
            const meta = peekCardMeta(c.expansionSetCode, c.cardNumber)
            const resolvedCard = meta?.name && (!c.name || c.name === '?')
              ? { ...c, name: meta.name, manaCost: c.manaCost || meta.manaCost }
              : c
            return { card: resolvedCard, zone: zoneName }
          }
        }
      }
    }`,
            'crossZone lookupCard top library peek',
          )
        }
        if (/[\\/]game[\\/]ResourceBar\.tsx$/.test(path)) {
          source = "import { LibraryStack } from 'manateca-library-stack'\nimport { Landmark, Sparkles, Layers, Eye } from 'lucide-react'\n" + source
          source = assertReplace(source, "import { useStore } from '../state/store'", "import { setState, useStore } from '../state/store'", 'ResourceBar setState import')
          source = assertReplace(
            source,
            `    if (player.topCard) {
      const topId = player.topCard.id || \`lib-top-\${player.playerId}\`
      res[topId] = {
        ...player.topCard,
        id: topId,
        faceDown: false,
      }
    }

    const startIndex = player.topCard ? 2 : 1`,
            `    const revealedTop = player.topCard ?? (side === 'my' ? peekCard : null)
    if (revealedTop) {
      const topId = revealedTop.id || \`lib-top-\${player.playerId}\`
      res[topId] = {
        ...revealedTop,
        id: topId,
        faceDown: false,
      }
    }

    const startIndex = revealedTop ? 2 : 1`,
            'ResourceBar libraryCards include peekCard',
          )
          source = assertReplace(
            source,
            '  }, [player.libraryCount, player.topCard, player.playerId])',
            '  }, [player.libraryCount, player.topCard, peekCard, player.playerId, side])',
            'ResourceBar libraryCards deps',
          )
          source = assertReplace(
            source,
            `  const libraryTargeted = useMemo(() => {
    const top = player.topCard
    if (!top) return false
    return (top.id != null && targetSet.has(top.id)) || (top.parentId != null && targetSet.has(top.parentId))
  }, [player.topCard, targetSet])`,
            `  const libraryTargeted = useMemo(() => {
    const top = player.topCard ?? (side === 'my' ? peekCard : null)
    if (!top) return false
    return (top.id != null && targetSet.has(top.id)) || (top.parentId != null && targetSet.has(top.parentId))
  }, [player.topCard, peekCard, side, targetSet])`,
            'ResourceBar libraryTargeted include peekCard',
          )
          source = assertReplace(
            source,
            `          <Button
            variant="link"
            type="button"
            data-testid="pile-card-library"`,
            `          {(() => {
            const shownTopCard = side === 'my' ? (peekCard ?? player.topCard ?? null) : null
            if (!shownTopCard || libraryCount <= 0) return null
            const shownTopId = shownTopCard.id || \`lib-top-\${player.playerId}\`
            const shownActionId = shownTopCard.parentId ?? shownTopCard.id ?? shownTopId
            const shownPlayableSet = new Set(playableIds ?? [])
            const isTopTarget = Boolean(
              shownTopCard.id && (targetSet.has(shownTopCard.id) || (shownTopCard.parentId && targetSet.has(shownTopCard.parentId))),
            )
            const isTopPlayable = Boolean(
              !isTopTarget && shownTopCard.id && (
                shownPlayableSet.has(shownTopCard.id) ||
                (shownTopCard.parentId && shownPlayableSet.has(shownTopCard.parentId)) ||
                playableByZone.library?.has(shownTopCard.id) ||
                (shownTopCard.parentId && playableByZone.library?.has(shownTopCard.parentId))
              ),
            )
            const shownTopTitle = shownTopCard.name && shownTopCard.name !== '?'
              ? t('game', 'top_card_peek', { name: shownTopCard.name })
              : t('game', 'top_card_peek_anon')
            const handleTopClick = () => {
              if (isTopTarget && onTargetClick && shownActionId) onTargetClick(shownActionId)
              else if (isTopPlayable && onPlayCrossZone && shownActionId) onPlayCrossZone(shownActionId)
              else setState({ inspectedCard: shownTopCard })
            }
            return (
              <div
                className={\`pile-card pile-card--top-peek\${isTopPlayable ? ' has-playable' : ''}\${isTopTarget ? ' target-zone' : ''}\`}
                data-testid="library-top-card-peek"
                data-zone-label="1ª Cima"
              >
                <CardSlot
                  cardId={shownTopId}
                  card={shownTopCard}
                  className="pile-card-face library-peek-card"
                  isPlayable={isTopPlayable}
                  isTarget={isTopTarget}
                  onClick={handleTopClick}
                  onHover={onCardHover}
                />
                <button
                  type="button"
                  className="top-peek-inspect-btn"
                  title={shownTopTitle}
                  aria-label={shownTopTitle}
                  onClick={(e) => {
                    e.stopPropagation()
                    setState({ inspectedCard: shownTopCard })
                  }}
                >
                  <Eye size={11} aria-hidden="true" />
                </button>
              </div>
            )
          })()}
          <Button
            variant="link"
            type="button"
            data-testid="pile-card-library"`,
            'ResourceBar pileCards library-top-card-peek slot',
          )
          source = assertReplace(
            source,
            '        {micro ? (\n          <>\n            {peekSlot}',
            '        {micro ? (\n          <>\n            {!noPiles && peekSlot}',
            'ResourceBar hide tiny peekSlot when noPiles',
          )
          source = assertReplace(source, '<Icon name="bookOpen" size={12} />', '<Layers size={13} aria-hidden="true" />', 'ResourceBar Layers icon')
          source = assertReplace(source, '<Icon name="skull" size={12} />', '<Landmark size={13} aria-hidden="true" />', 'ResourceBar Landmark icon')
          source = assertReplaceAll(source, /data-testid="pile-card-(library|graveyard|exile)"/g,
            (testId, zone) => `${testId}\n            data-zone-label={t('game', 'pile_${zone}')}`, 'ResourceBar pile zone labels')
          source = assertReplace(source, '<SleeveBack sleeve={librarySleeve} />',
            '<LibraryStack variant="battlefield"><SleeveBack sleeve={librarySleeve} /></LibraryStack>', 'ResourceBar LibraryStack')
          for (const [zone, icon, count] of [['graveyard', 'Landmark', 'graveyardCount'], ['exile', 'Sparkles', 'exileCount']]) {
            source = assertReplace(source, `<span className="pile-card-label">{t('game', 'pile_${zone}')}</span>`,
              `<span className="mana-empty-zone"><${icon} aria-hidden="true" size={24} /><span className="pile-card-label">{t('game', 'pile_${zone}')}</span><small>{${count}}</small></span>`, `ResourceBar empty ${zone}`)
          }
        }
        if (/[\\/]game[\\/]PhaseDial\.tsx$/.test(path)) {
          source = "import { Circle, RotateCcw, Sun, Layers, Swords, Sword, Shield, Crosshair, Sparkles, Hourglass, Hammer } from 'lucide-react'\n" + source
          source = source.replace('export const DIAL_CORE', "const phaseIcons: Record<string, typeof Circle> = { UNTAP: RotateCcw, UPKEEP: Sun, DRAW: Layers, PRECOMBAT_MAIN: Hammer, COMBAT: Swords, POSTCOMBAT_MAIN: Hammer, END_TURN: Hourglass, END: Hourglass, BEGIN_COMBAT: Sparkles, DECLARE_ATTACKERS: Sword, DECLARE_BLOCKERS: Shield, COMBAT_DAMAGE: Crosshair, END_COMBAT: Sparkles }\nconst phaseIcon = (key: string) => { const Icon = phaseIcons[key] ?? Circle; return <Icon aria-hidden=\"true\" size={14} /> }\nexport const DIAL_CORE")
          source = source.replaceAll('<span className="phase-dial-pip-label">{s.label}</span>', '<span className="phase-dial-pip-label">{phaseIcon(s.key)}{s.label}</span>')
          source = source.replaceAll('<span className="phase-dial-sat-label">{s.label}</span>', '<span className="phase-dial-sat-label">{phaseIcon(s.key)}</span>')
        }
        if (/[\\/]i18n[\\/]locales[\\/]it\.ts$/.test(path)) {
          source = source.replace("pass_priority: 'Cedi Priorità (Spazio)'", "pass_priority: 'Cedi priorità (Spazio)'")
        }
        if (/[\\/]game[\\/]PlayerInfoBar\.tsx$/.test(path)) {
          source = "import { useContext as useAvatarContext } from 'react'\nimport { Heart } from 'lucide-react'\nimport { avatarStore, LocalPortrait } from 'manateca-field-mats'\n" + source
          source = source.replace('<span className="player-name" data-priority=', '<span className="player-name" title={player.name} data-priority=')
          source = source.replace("title={t('game', 'life')}>\n          <span className=\"life-value\"", "title={t('game', 'life')}>\n          <Heart className=\"mana-life-heart\" aria-hidden=\"true\" />\n          <span className=\"life-value\"")
          source = source.replace('  const avatarId =', '  const personalAvatar = avatarStore.use()\n  const localPortrait = useAvatarContext(LocalPortrait)\n  const avatarId =')
          const start = source.indexOf('        {portrait ? (\n          <span className="pp-av"')
          const end = source.indexOf('        {flagName &&', start)
          if (start < 0 || end < 0) throw new Error('Unexpected Nexus avatar slot')
          source = source.slice(0, start) + `        {player.controlled && (localPortrait ?? myConn?.avatarId ?? 0) === 0 && personalAvatar
          ? <img className="duel-avatar-image" src={personalAvatar} alt="" />
          : <span className="pp-av duel-portrait" data-portrait={(player.controlled ? localPortrait : undefined) ?? avatarId ?? ''} aria-hidden="true" />}
` + source.slice(end)
          source = source.replace(/^import AvatarImage[^\n]+\n/m, '')
        }
        source = source.replaceAll('https://cards.scryfall.io/back.png', sleeve)
        if (/[\\/]decks[\\/]ArenaManaSymbols\.tsx$/.test(path)) {
          source = source.replace(/return `\$\{cleanBase\}symbols\/(INFINITY|HALF|\$\{clean\})\.svg`/g,
            (_, symbol) => `return embeddedSymbols[${symbol === '${clean}' ? 'clean' : JSON.stringify(symbol)}] ?? ''`)
          source += `\nconst embeddedSymbols: Record<string, string> = ${JSON.stringify(symbols)}\n`
        }
        // Start replacements with an identifier to preserve semicolon insertion.
        if (source.includes('document.documentElement')) {
          source = source.replaceAll('document.documentElement', 'manatecaDocumentRoot()')
          source += `\nfunction manatecaDocumentRoot() { return ${embeddedRoot} as HTMLElement | null ?? document.documentElement }\n`
        }
        if (source.includes('document.body')) {
          source = source.replaceAll('document.body', 'manatecaDocumentBody()')
          source += `\nfunction manatecaDocumentBody() { return ${embeddedRoot} as HTMLElement | null ?? document.body }\n`
        }
        return { contents: source, loader: path.endsWith('.tsx') ? 'tsx' : 'ts' }
      })
    },
  }],
})

const js = runtime.outputFiles.find(file => file.path.endsWith('.js')).text
const css = postcss.parse(runtime.outputFiles.find(file => file.path.endsWith('.css')).text)
css.walkRules(rule => {
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && /keyframes$/.test(parent.name)) return
  }
  rule.selectors = rule.selectors.map(selector => {
    const root = /^(?::root|html|body|#root)(?=$|[\s.:[#>+~])/
    if (root.test(selector)) {
      return selector.replace(root, '.mana-nexus').replace(/^(\.mana-nexus[^ ]*)\s+(?:body|#root)(?=$|[\s.:[#>+~])/, '$1')
    }
    return `:where(.mana-nexus) ${selector}`
  })
})
const banner = `/* XMage Nexus v0.7.1 (${commit}). See LICENSE.nexus.txt. Generated by build.mjs. */\n`
for (const [name, contents] of [['runtime.js', js], ['runtime.css', css.toString()]]) {
  const output = banner + contents
  await writeFile(join(here, name), output)
  console.log(name, createHash('sha256').update(output).digest('hex'))
}
