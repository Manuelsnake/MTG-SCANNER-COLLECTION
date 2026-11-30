// Drives the embedded WebView with the same runtime payload shipped by NSIS.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { findTestRoom, openRelayTestGuest, openTestGuest } from './verify-network.mjs'

const [exePath, playwrightPath, reuseProfile] = process.argv.slice(2)
const upgrade = process.env.MANATECA_DUELS_UPGRADE_TEST === '1'
const reconnectOnly = upgrade && process.env.MANATECA_DUELS_RECONNECT_ONLY === '1'
const hostAddress = process.env.MANATECA_DUELS_HOST_ADDRESS
const online = hostAddress === 'relay'
const repairTest = process.env.MANATECA_DUELS_REPAIR_TEST === '1'
const ornateTest = process.env.MANATECA_DUELS_ORNATE_TEST === '1'
const responsiveTest = ornateTest || process.env.MANATECA_DUELS_RESPONSIVE_TEST === '1'
const preferencesTest = process.env.MANATECA_DUELS_PREFERENCES_TEST === '1'
const priorityOnly = process.env.MANATECA_DUELS_PRIORITY_TEST === '1'
const contextual = process.env.MANATECA_DUELS_CONTEXTUAL_TEST === '1'
const botDeckTest = ['1', 'shared'].includes(process.env.MANATECA_DUELS_BOT_DECK_TEST)
const libraryOnly = process.env.MANATECA_DUELS_LIBRARY_TEST === '1'
const restyle = process.env.MANATECA_DUELS_RESTYLE_TEST === '1'
const visualOnly = restyle || responsiveTest || process.env.MANATECA_DUELS_VISUAL_TEST === '1'
if (!exePath || !playwrightPath) throw Error('Pass the isolated beta debug executable beside the extracted resources, and Playwright index.mjs')
const exe = resolve(exePath)
assert.match(exe, /[\\/]debug[\\/]/, 'Only the isolated debug build may be started')
assert.ok(existsSync(join(dirname(exe), 'bin/xmage/runtime-v071.tar.gz')), 'Packaged runtime is required')
const { chromium } = await import(pathToFileURL(resolve(playwrightPath)).href)
const root = reuseProfile ? resolve(reuseProfile) : mkdtempSync(join(tmpdir(), 'manateca-nexus-native-'))
if (reuseProfile) {
  assert.match(basename(root), /^manateca-nexus-native-/)
  if (upgrade) assert.ok(existsSync(join(root, 'collection-test.db')), 'An isolated copy of the production database is required')
  else assert.match(readFileSync(join(root, 'native.log'), 'utf8'), /STRICT ISOLATION ACTIVE/)
}
const existingRuntime = existsSync(join(root, 'xmage-test'))
const nativeLog = join(root, 'native.log')
const initialLogSize = existsSync(nativeLog) ? readFileSync(nativeLog).length : 0
const children = []
const host = '127.0.0.1'
const origin = 'http://tauri.localhost'
const offset = process.env.MANATECA_XMAGE_ALT_PORTS === '1' ? 1100 : 0
const socket = `ws://127.0.0.1:${28787 + offset}/manateca`
const debugPort = 29321 + offset
const debug = `http://127.0.0.1:${debugPort}`
const xmagePorts = [27171, 27172, 28787, 28788].map(port => port + offset)
const ports = [...xmagePorts, debugPort]
let browser
let page
let latestGame
const clusterFixture = libraryOnly && process.env.MANATECA_DUELS_CLUSTER_FIXTURE === '1'
const errors = []

function start(label, file, args, options) {
  const log = openSync(join(root, label + '.log'), 'a')
  try {
    const child = spawn(file, args, { ...options, windowsHide: true, stdio: ['ignore', log, log] })
    const exited = new Promise(done => {
      child.once('exit', (code, signal) => {
        if (visualOnly) console.log(`${label} exited: ${code ?? signal}`)
        done()
      })
      child.once('error', done)
    })
    children.push({ label, child, exited })
    return child
  } finally {
    closeSync(log)
  }
}

async function waitFor(label, check, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    for (const { child, label: processName } of children) {
      if (!child.pid || child.exitCode !== null) throw Error(`${processName} exited while waiting for ${label}`)
    }
    const result = await check()
    if (result) return result
    await delay(250)
  }
  throw Error('Timeout: ' + label)
}

function tcpOpen(port) {
  return new Promise(done => {
    const client = connect({ port, host })
    client.setTimeout(700)
    for (const event of ['connect', 'error', 'timeout']) {
      client.once(event, () => { client.destroy(); done(event === 'connect') })
    }
  })
}

verify: try {
  console.log('Isolated run:', root)
  for (const port of ports) {
    await new Promise((resolve, reject) => {
      const server = createServer()
      server.once('error', reject)
      server.listen(port, host, () => server.close(resolve))
    })
  }
  const webview = mkdtempSync(join(root, 'webview-'))
  for (const path of ['appdata', 'localappdata']) mkdirSync(join(root, path), { recursive: true })
  start('native', exe, [], { env: {
    ...process.env,
    APPDATA: join(root, 'appdata'),
    LOCALAPPDATA: join(root, 'localappdata'),
    MANATECA_ISOLATED_TEST_MODE: '1',
    MANATECA_TEST_DATABASE_PATH: join(root, 'collection-test.db'),
    WEBVIEW2_USER_DATA_FOLDER: webview,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-debugging-address=127.0.0.1`,
  } })
  await waitFor('native WebView', () => tcpOpen(debugPort))
  browser = await chromium.connectOverCDP(debug, { timeout: 10_000 })
  const context = browser.contexts()[0]
  page = await waitFor('ManaTeca page', () => context.pages().find(candidate => candidate.url().startsWith(origin)))
  page.setDefaultTimeout(10_000)
  let offlineArtwork = false
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return (['tauri.localhost', 'ipc.localhost', host, 'asset.localhost'].includes(url.hostname)
      || ((visualOnly || contextual || libraryOnly) && !offlineArtwork && ['api.scryfall.com', 'cards.scryfall.io'].includes(url.hostname)))
      ? route.continue()
      : route.abort()
  })
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /ErrorBoundary|TypeError|ReferenceError|Minified React/.test(message.text())) {
      errors.push(message.text().slice(0, 1100))
    }
  })
  assert.equal(await page.evaluate(() => location.origin), origin)
  assert.match(readFileSync(nativeLog).subarray(initialLogSize).toString('utf8'), /STRICT ISOLATION ACTIVE/)
  console.log('PASS main Tauri WebView origin', origin)

  if (upgrade || clusterFixture) await page.evaluate(url => {
    const NativeWebSocket = window.WebSocket
    const test = window.manatecaSocketTest = { count: 0, current: null }
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args, newTarget) {
        const connection = Reflect.construct(target, args, newTarget)
        if (connection.url === url) {
          test.count++
          test.current = connection
        }
        return connection
      },
    })
  }, socket)
  const inbound = []
  let lastSeatMessage
  const commands = []
  let sampleDeck
  const deckJoins = []
  const engineReplies = new Map()
  page.on('websocket', ws => {
    if (ws.url() !== socket) return
    ws.on('framereceived', ({ payload }) => {
      const event = JSON.parse(payload.toString())
      if (botDeckTest && event.requestId != null) engineReplies.set(String(event.requestId), event)
      if (event.method?.startsWith('GAME_')) inbound.push(event)
      if (event.method?.startsWith('GAME_')) {
        const game = event.data?.gameView ?? event.data
        if (Array.isArray(game?.players)) latestGame = { game, event }
      }
      if (hostAddress && payload.toString().includes('Mazzo%20ospite')) lastSeatMessage = event.data
    })
    ws.on('framesent', ({ payload }) => {
      const command = JSON.parse(payload.toString())
      if (command.action !== 'authenticate') commands.push(command.action)
      if (botDeckTest && command.action === 'joinTable') deckJoins.push(command)
      if (hostAddress && command.action === 'joinTable' && command.args?.playerType === 'HUMAN') sampleDeck = command.args.deck
    })
  })
  if (repairTest) {
    await page.locator('.workspace-nav-link').filter({ hasText: /Impostazioni|Settings/i }).click()
    const diagnostics = page.locator('#settings-duels')
    page.once('dialog', dialog => dialog.accept())
    await diagnostics.getByRole('button', { name: /Ripara runtime|Repair runtime/ }).click()
    await diagnostics.getByText(/Catalogo disponibile|Card catalog ready/).waitFor({ timeout: 180000 })
    await waitFor('diagnostic releases Java processes', async () =>
      (await Promise.all(xmagePorts.map(tcpOpen))).every(open => !open), 12000)
    assert.ok(readdirSync(join(root, 'xmage-test')).some(name => name.startsWith('runtime-precedente-')))
    console.log('PASS consented runtime repair retained the previous runtime, reached a ready catalog and closed Java')
  } else if (botDeckTest) {
    const fixtures = [
      { name: 'Test goblin', commander: 'Krenko, Mob Boss', land: 'Mountain' },
      { name: 'Test elfo', commander: "Yeva, Nature's Herald", land: 'Forest' },
      { name: 'Test zombie', commander: 'Gisa, Glorious Resurrector', land: 'Swamp' },
      { name: 'Test cavaliere', commander: 'Keleth, Sunmane Familiar', land: 'Plains' },
      { name: 'Test non implementato', commander: 'Keleth, Sunmane Familiar', land: 'Card Not Implemented Fixture' },
    ].map(fixture => ({ ...fixture, id: crypto.randomUUID() }))
    await page.evaluate(async decks => {
      const invoke = window.__TAURI_INTERNALS__.invoke
      for (const { id, name, commander, land } of decks) {
        await invoke('save_deck', { deck: { id, name, format: 'commander', cards: [
          { name: commander, quantity: 1, commander: true },
          { name: land, quantity: 99, commander: false },
        ] } })
      }
    }, fixtures)
    const inventoryBefore = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_inventory_items', { search: null, collectionId: null }))
    const decksBefore = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('list_decks'))
    const [goblin, elf, zombie, knight, invalid] = fixtures
    const nav = page.locator('.workspace-nav-link').filter({ hasText: /Duelli|Duels/i })
    await nav.click()
    const open = page.getByRole('button', { name: /Avvia Commander|Start Commander/ })
    const lobby = page.getByTestId('commander-private-room')
    const play = lobby.getByRole('button', { name: /Inizia partita|Start match/ })
    const battlefield = page.locator('.mana-nexus .game')
    const handLand = battlefield.locator('.hand-card[data-card-name="Mountain"]').first()
    async function selectBot(index, deck) {
      await lobby.getByRole('button', { name: new RegExp('(Mazzo di |Deck for )Bot ' + index + '$') }).click()
      const dialog = page.getByRole('dialog')
      const select = dialog.getByRole('combobox')
      await select.selectOption(deck.id)
      assert.ok((await select.locator('option:checked').innerText()).includes(deck.commander))
      if (deck === invalid) {
        await dialog.getByRole('alert').filter({ hasText: /Card Not Implemented Fixture/i }).waitFor()
      } else {
        await dialog.getByRole('status').filter({ hasText: /Compatibile|Compatible/i }).waitFor({ timeout: 30_000 })
      }
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
    async function match(expected, configure) {
      await page.locator('.local-mode select').selectOption(String(expected.length))
      await open.click()
      await lobby.waitFor({ timeout: 180_000 })
      await lobby.getByRole('button', { name: /^(Pronto|Ready)$/ }).click()
      await play.waitFor()
      await configure()
      const startJoin = deckJoins.length
      const startFrame = inbound.length
      await play.click()
      await battlefield.waitFor({ timeout: 60_000 })
      const joined = deckJoins.slice(startJoin)
      assert.equal(joined.length, expected.length + 1)
      for (const [index, fixture] of expected.entries()) {
        const { requestId, args } = joined.find(value => value.args.playerName === 'Bot ' + (index + 1))
        assert.equal(engineReplies.get(String(requestId))?.ok, true, 'XMage accepted the bot deck')
        assert.equal(args.deck.name, fixture.name)
        assert.equal(args.deck.commanders[0].cardName, fixture.commander)
        const main = args.deck.cards.filter(card => card.cardName !== fixture.commander)
        assert.equal(main.reduce((sum, card) => sum + card.amount, 0), 99)
        assert.ok(main.every(card => card.cardName === fixture.land))
      }
      const human = joined.find(value => value.args.playerType === 'HUMAN')
      assert.equal(engineReplies.get(String(human.requestId))?.ok, true)
      assert.equal(human.args.deck.commanders[0].cardName, goblin.commander)
      assert.ok(human.args.deck.cards.some(card => card.cardName === 'Shock'), 'player still uses independent sample deck')
      await waitFor('XMage public command zones for all bot seats', () => inbound.slice(startFrame).some(event => {
        const game = event.data?.gameView ?? event.data
        return Array.isArray(game?.players) && expected.every((fixture, index) => {
          const bot = game.players.find(player => player.name === 'Bot ' + (index + 1))
          return bot && JSON.stringify(bot.commandList).includes(fixture.commander)
        })
      }))
      await battlefield.getByRole('button', { name: /tieni.*mano|keep.*hand/i }).first().click()
      const pass = battlefield.locator('.big-action-btn.interactive').first()
      await waitFor('a land from each assigned bot deck reached the battlefield', async () => {
        const games = inbound.slice(startFrame).map(event => event.data?.gameView ?? event.data)
        const observed = expected.every((fixture, index) => games.some(game => {
          const bot = game?.players?.find(player => player.name === 'Bot ' + (index + 1))
          return Object.values(bot?.battlefield ?? {}).some(card => card.name === fixture.land)
        }))
        if (observed) return true
        if (await battlefield.getByText(/scegli una carta da scartare|choose a card to discard/i).first().isVisible()) {
          await handLand.press('Enter', { timeout: 1200 }).catch(() => {})
        } else if (await pass.isVisible()) await pass.click({ timeout: 1200 }).catch(() => {})
        return false
      }, 60_000)
      console.log('PASS accepted full lists, public commanders and lands played by each bot:', expected.map(deck => deck.commander).join(' / '))
      await page.getByRole('button', { name: /Esci dalla partita|Leave match/ }).click()
      await open.waitFor()
    }
    if (process.env.MANATECA_DUELS_BOT_DECK_TEST !== 'shared') {
      await match([elf], async () => {
        await selectBot(1, invalid)
        assert.equal(await play.isEnabled(), false)
        await selectBot(1, elf)
        console.log('PASS incompatible deck blocked and replaced before the match')
      })
      await match([elf, zombie, knight], async () => {
        await selectBot(1, elf)
        await selectBot(2, zombie)
        await selectBot(3, knight)
      })
    }
    await match([elf, elf], async () => {
      await selectBot(1, elf)
      await selectBot(2, elf)
    })
    assert.deepEqual(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('list_decks')), decksBefore)
    assert.deepEqual(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_inventory_items', { search: null, collectionId: null })), inventoryBefore)
    assert.deepEqual(errors, [])
    console.log('PASS saved decks and inventory unchanged')
  } else {
  const fixtureSuffix = crypto.randomUUID().slice(0, 8)
  const onlineFixtures = [
    { name: 'Test Yeva', commander: "Yeva, Nature's Herald", land: 'Forest' },
    { name: 'Test Gisa', commander: 'Gisa, Glorious Resurrector', land: 'Swamp' },
  ].map(fixture => ({ ...fixture, name: fixture.name + ' ' + fixtureSuffix }))
  if (process.env.MANATECA_DUELS_SWAP_DECKS === '1') onlineFixtures.reverse()
  const [hostFixture, guestFixture] = onlineFixtures
  const hostDeckId = crypto.randomUUID()
  const invalidHostDeck = online && process.env.MANATECA_DUELS_INVALID_HOST_TEST === '1'
  if (hostAddress) await page.evaluate(async ({ id, fixture, invalid }) => {
    await window.__TAURI_INTERNALS__.invoke('save_deck', { deck: {
      id, name: fixture.name, format: 'commander', cards: [
        { name: fixture.commander, quantity: 1, commander: true },
        { name: fixture.land, quantity: invalid ? 98 : 99, commander: false },
      ],
    } })
  }, { id: hostDeckId, fixture: hostFixture, invalid: invalidHostDeck })
  const nav = page.locator('.workspace-nav-link')
  await nav.filter({ hasText: /Duelli|Duels/i }).click()
  const button = page.getByRole('button', { name: /Avvia Commander|Start Commander/ })
  const leave = page.getByRole('button', { name: /Esci dalla partita|Leave match/ })
  assert.equal(await page.locator('.nexus-experimental input[type=password]').count(), 0)
  const playerField = page.getByLabel(/Nome giocatore|Player name/)
  const savedDeck = page.getByLabel(/Mazzo Commander|Commander deck/)
  const portsClosed = async () =>
    (await Promise.all(xmagePorts.map(tcpOpen))).every(open => !open)
  const inventorySummary = () => page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke
    const items = await invoke('get_inventory_items', { search: null, collectionId: null })
    return { entries: items.length, copies: items.reduce((total, item) => total + item.quantity, 0) }
  })
  let inventoryBefore
  async function verifyContextual() {
    const lobby = page.getByTestId('commander-private-room')
    const ownSeat = lobby.locator('.duel-room-seat[data-local=true]')
    const ready = lobby.getByRole('button', { name: /^(Pronto|Ready)$/ })
    const unready = lobby.getByRole('button', { name: /^(Non pronto|Not ready)$/ })
    const startMatch = lobby.getByRole('button', { name: /Inizia partita|Start match/ })
    const avatars = ownSeat.getByRole('button', { name: /Cambia avatar|Change avatar/ })
    const deck = ownSeat.getByRole('button', { name: /Mazzo e sleeve|Deck and sleeve/ })
    const mat = ownSeat.getByRole('button', { name: /Cambia campo|Change battlefield/ })
    const screenshot = name => page.screenshot({ path: join(root, 'restyle-' + name + '.png') })
    await page.setViewportSize({ width: 1600, height: 900 })
    assert.equal(await page.getByLabel(/Mazzo Commander|Commander deck/).count(), 0)
    assert.equal(await page.getByLabel(/Importa avatar|Import avatar/).count(), 0)
    await button.click()
    await ownSeat.waitFor({ timeout: 180000 })
    assert.equal(await lobby.locator('.duel-room-seat').count(), 4)
    await ready.click()
    await unready.waitFor()
    await avatars.click()
    let dialog = page.getByRole('dialog')
    await dialog.getByLabel(/Importa avatar|Import avatar/).setInputFiles('src/pages/duels/xmage/nexus/portraits.webp')
    await dialog.locator('img.duel-avatar-preview').waitFor()
    await dialog.getByRole('button', { name: /Maga del gelo|Frost mage/ }).click()
    await screenshot('avatar')
    await dialog.getByRole('button', { name: /Conferma avatar|Confirm avatar/ }).click()
    await avatars.locator('[data-portrait="11"]').waitFor()
    await unready.waitFor()
    await deck.click()
    const select = dialog.getByLabel(/Mazzo Commander|Commander deck/)
    const options = await select.locator('option').allTextContents()
    assert.ok(options.length > 1, 'Commander deck from the isolated production copy')
    await select.selectOption({ index: 1 })
    await ownSeat.getByText(options[1], { exact: true }).waitFor({ timeout: 60000 })
    await ready.waitFor()
    await waitFor('ready invalidated by the deck change', async () => !await startMatch.isEnabled())
    await dialog.getByLabel(/Dorso del grimorio|Library sleeve/).selectOption('midnight')
    await deck.locator('[data-sleeve-id=midnight]').waitFor()
    await screenshot('deck-sleeve')
    await dialog.press('Escape')
    await ready.click()
    await unready.waitFor()
    await mat.click()
    await dialog.getByLabel(/^(Sfondo|Playmat)$/).selectOption('grove')
    await dialog.getByLabel(/Scala del tappetino|Playmat scale/).press('End')
    assert.equal(await mat.getAttribute('data-field-mat'), 'grove')
    await screenshot('playmat')
    await dialog.press('Escape')
    await unready.waitFor()
    await screenshot('lobby-four')
    await startMatch.click()
    const board = page.locator('.mana-nexus .game')
    await board.waitFor({ timeout: 30000 })
    await board.getByText(/Vraska/i).first().waitFor({ timeout: 15000 })
    const hand = board.getByRole('button', { name: /tieni.*mano|keep.*hand/i })
    await hand.first().click({ timeout: 30000 })
    const priority = board.locator('.phase-dial-core .big-action-btn.interactive')
    await waitFor('central priority', async () => {
      if (!await priority.isVisible()) return false
      const label = await priority.innerText()
      if (/cedi priorità|pass priority/i.test(label)) return true
      if (/risolvi|resolve/i.test(label)) await priority.click()
      return false
    }, 45000)
    const library = board.locator('.mana-seat-dock').getByTestId('pile-card-library')
    assert.ok(Number(await library.getAttribute('data-count')) > 0)
    const cover = library.locator('.mana-library-cover')
    await cover.waitFor()
    assert.equal(await cover.evaluate(el => getComputedStyle(el).transform), 'none')
    await library.locator('[data-sleeve-id=midnight]').waitFor()
    await board.locator('[data-field-slot="0"][data-field-mat=grove]').waitFor()
    await board.locator('.mana-seat-dock [data-portrait="11"]').waitFor()
    const closePile = page.locator('.mana-nexus .pile-overlay-close').first()
    for (const zone of ['library', 'graveyard', 'exile']) {
      await board.locator('.mana-seat-dock').getByTestId('pile-card-' + zone).click()
      await closePile.waitFor()
      await closePile.click()
    }
    const focus = board.locator('[data-testid^=seat-focus-]').first()
    for (const [width, height] of [[1366, 768], [1600, 900], [1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width, height })
      assert.equal(await board.locator('.arena-opp-cell').count(), 3)
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight))
      await waitFor('equal overview panels', () => board.locator('.arena-opp-cell').evaluateAll(cells => {
        const widths = cells.map(cell => cell.getBoundingClientRect().width)
        return Math.max(...widths) - Math.min(...widths) < 8
      }))
      await screenshot('battlefield-' + width)
      await focus.click()
      await board.locator('.seat-focus-on').waitFor()
      await screenshot('focus-' + width)
      await board.getByTestId('seat-focus-all').click()
      await board.locator('.seat-focus-on').waitFor({ state: 'detached' })
    }
    await library.screenshot({ path: join(root, 'restyle-grimorio.png') })
    await board.locator('.phase-dial').screenshot({ path: join(root, 'restyle-priorita.png') })
    const step = board.getByTestId('phase-bar-step-UPKEEP')
    const tooltip = await step.getAttribute('title')
    assert.ok(tooltip?.includes('('))
    await step.click()
    await waitFor('phase stop changed', async () => await step.getAttribute('title') !== tooltip)
    await step.click()
    const passes = () => commands.filter(action => action === 'sendPlayerBoolean').length
    const before = passes()
    await priority.click()
    await waitFor('priority button reached engine', () => passes() > before)
    await priority.waitFor({ timeout: 35000 })
    const beforeKey = passes()
    await page.keyboard.press('Space')
    await waitFor('priority shortcut reached engine', () => passes() > beforeKey)
    console.log('PASS four-seat lobby, contextual editors, deck revalidation, appearance and ready state')
    console.log('PASS real battlefield 1600×900 and 1920×1080, focus/overview, sleeve, library interaction, phase stop, click and Space priority')
    await leave.click()
    await button.waitFor()
    await waitFor('closed first Commander table', portsClosed, 12000)
    await page.getByLabel(/Avversari|Opponents/).selectOption('1')
    await button.click()
    await ownSeat.waitFor({ timeout: 180000 })
    assert.equal(await lobby.locator('.duel-room-seat').count(), 2)
    await avatars.locator('[data-portrait="11"]').waitFor()
    await deck.locator('[data-sleeve-id=midnight]').waitFor()
    assert.equal(await mat.getAttribute('data-field-mat'), 'grove')
    await screenshot('lobby-two')
    await lobby.getByRole('button', { name: /Esci dalla stanza|Leave room/ }).click()
    await button.waitFor()
    await waitFor('closed second Commander table', portsClosed, 12000)
    assert.deepEqual(errors, [])
    console.log('PASS two-seat lobby with real bot and appearance retained in the next session')
  }
  if (upgrade) {
    await page.getByRole('heading', { name: /Duelli Commander|Commander Duels/ }).waitFor()
    inventoryBefore = await inventorySummary()
    assert.ok(inventoryBefore.entries > 0)
    console.log('PASS real deck and inventory visible from the isolated production copy', inventoryBefore)
    await playerField.fill('ManaTecaTest')
    if (preferencesTest && !contextual) {
      await page.locator('.duel-avatar-controls select').selectOption('11')
      await page.locator('.duel-avatar-preview[data-portrait="11"]').waitFor()
      await page.screenshot({ path: join(root, 'avatar-preset.png') })
      await page.getByLabel(/Importa avatar|Import avatar/).setInputFiles('src/pages/duels/xmage/nexus/playmats/astral-ruins.webp')
      await page.locator('img.duel-avatar-preview').waitFor()
      await page.screenshot({ path: join(root, 'avatar-personal.png') })
    }
  }
  if (restyle) {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.getByRole('heading', { name: /Duelli Commander|Commander Duels/ }).waitFor()
    await page.screenshot({ path: join(root, 'commander-menu.png') })
    await button.click()
    const tips = page.locator('.commander-tip p')
    const firstTip = await tips.innerText()
    await page.getByRole('button', { name: /Consiglio successivo|Next tip/ }).click()
    assert.notEqual(await tips.innerText(), firstTip)
    assert.equal(await page.locator('.commander-steps [aria-current=step]').count(), 1)
    await page.screenshot({ path: join(root, 'commander-loading.png') })
    await page.getByRole('button', { name: /Annulla avvio|Cancel startup/ }).click()
    await button.waitFor()
    await waitFor('ports closed after cancellation', async () =>
      (await Promise.all(xmagePorts.map(tcpOpen))).every(open => !open), 8000)
    console.log('PASS Commander menu, real loading steps, changing tips and cancellation')
  }
  if (libraryOnly) {
    // Preview only the changed library rules in the existing isolated native build.
    if (process.env.MANATECA_DUELS_LIBRARY_CSS_PREVIEW === '1') {
      const css = readFileSync('src/pages/duels/xmage/nexus/host.css', 'utf8')
      const start = css.indexOf('.mana-library-stack {\n')
      const end = css.indexOf('.mana-nexus .mana-seat-dock .resource-pile-cards .pile-card {', start)
      assert.ok(start >= 0 && end > start)
      await page.addStyleTag({ content: css.slice(start, end) })
    }
    const lobby = page.getByTestId('commander-private-room')
    const ownDeck = lobby.locator('[data-local="true"]').getByRole('button', { name: /Mazzo e sleeve|Deck and sleeve/ })
    const dialog = page.getByRole('dialog', { name: /Mazzo e sleeve|Deck and sleeve/ })
    const checkStack = async (container, variant) => {
      const stack = container.locator('[data-library-variant="' + variant + '"]')
      await stack.locator('[data-sleeve-id="custom"]').waitFor()
      const outer = await container.boundingBox()
      assert.ok(outer)
      const deck = stack.locator('.mana-library-deck')
      assert.equal(await deck.evaluate(el => getComputedStyle(el).transform), 'none')
      const face = stack.locator('.mana-library-cover')
      const cover = await face.boundingBox()
      assert.ok(cover && cover.width > 18 && cover.height > 12 && cover.x >= outer.x - 1 && cover.y >= outer.y - 1
        && cover.x + cover.width <= outer.x + outer.width + 1 && cover.y + cover.height + 6 <= outer.y + outer.height + 1,
      JSON.stringify({ variant, cover, outer }))
      assert.notEqual(await face.evaluate(el => getComputedStyle(el).boxShadow), 'none')
    }
    const capture = (name) => page.screenshot({ path: join(root, 'grimorio-' + name + '.png') })
    await page.setViewportSize({ width: 1600, height: 900 })
    await button.click()
    await ownDeck.click({ timeout: 180000 })
    await dialog.getByLabel(/Dorso del grimorio|Library sleeve/).selectOption('ember')
    await ownDeck.locator('[data-sleeve-id="ember"]').waitFor()
    assert.match(await ownDeck.locator('[data-sleeve-id="ember"]').evaluate(el => getComputedStyle(el).backgroundImage), /data:image\/svg\+xml/)
    await capture('brace-lobby')
    await dialog.getByLabel(/Importa dorso|Import sleeve/).setInputFiles('src/pages/duels/xmage/nexus/portraits.webp')
    await checkStack(ownDeck, 'lobby')
    await dialog.press('Escape')
    for (const [width, height] of [[1600, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height })
      await checkStack(ownDeck, 'lobby')
      await capture('lobby-' + width)
    }
    await ownDeck.screenshot({ path: join(root, 'grimorio-lobby-dettaglio.png') })
    await lobby.getByRole('button', { name: /^(Pronto|Ready)$/ }).click()
    await lobby.getByRole('button', { name: /Inizia partita|Start match/ }).click()
    const board = page.locator('.mana-nexus .game')
    await board.waitFor({ timeout: 30000 })
    await board.getByRole('button', { name: /tieni.*mano|keep.*hand/i }).first().click({ timeout: 30000 })
    const dock = board.locator('.mana-seat-dock')
    const library = dock.getByTestId('pile-card-library')
    await waitFor('visible library count', async () => Number(await library.getAttribute('data-count')) <= 92)
    await page.mouse.move(2, 2)
    for (const [width, height] of [[1600, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height })
      await checkStack(library, 'battlefield')
      assert.equal(await library.locator('.pile-card-count').innerText(), await library.getAttribute('data-count'))
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight))
      await capture('battlefield-' + width)
    }
    await dock.locator('.resource-pile-cards').screenshot({ path: join(root, 'grimorio-battlefield-dettaglio.png') })
    for (const zone of ['library', 'graveyard', 'exile']) {
      await dock.getByTestId('pile-card-' + zone).click()
      const close = page.locator('.mana-nexus .pile-overlay-close').first()
      await close.waitFor()
      await close.click()
    }
    if (clusterFixture) {
      await page.mouse.move(2, 2)
      assert.ok(latestGame?.event.objectId)
      const game = structuredClone(latestGame.game)
      const local = game.players.find(player => player.controlled)
      const token = (name, count, power) => Array.from({ length: count }, (_, index) => {
        const id = crypto.randomUUID()
        return [id, { id, name, displayName: name, isToken: true, mageObjectType: 'TOKEN', cardTypes: ['Creature'],
          power, toughness: power, controllerId: local.playerId, tapped: false, rules: [], index }]
      })
      local.battlefield = Object.fromEntries([...token('Pedina prova', 43, '1'), ...token('Pedina distinta', 4, '2')])
      const event = latestGame.event
      await page.evaluate(message => {
        const connection = window.manatecaSocketTest.current
        if (!connection) throw new Error('No active WebSocket for the visual fixture')
        connection.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
      }, { ...event, seq: undefined, method: 'GAME_UPDATE', data: event.data?.gameView ? { ...event.data, gameView: game } : game })
      const groups = board.locator('.mana-arena-local .token-pile[data-stack-name="Pedina prova"]')
      await groups.nth(2).waitFor()
      assert.deepEqual(await groups.evaluateAll(nodes => nodes.map(node => node.dataset.count)), ['20', '20', '3'])
      assert.equal(await groups.and(board.locator('[data-follows-family=true]')).count(), 2)
      assert.deepEqual(await groups.locator('.stack-group-badge').allTextContents(), ['×20', '×20', '×3'])
      await capture('sottopile-fixture')
      console.log('PASS visual fixture 20/20/3, adjacent groups of the same token and count badges')
    }
    await leave.click()
    await button.waitFor()
    await waitFor('XMage shutdown', portsClosed, 12000)
    assert.deepEqual(errors, [])
    console.log('PASS custom sleeve in lobby and real battlefield, contained stack at 1600×900 and 1920×1080, live count and all three zone clicks')
  } else if (contextual) {
    await verifyContextual()
  } else if (hostAddress) {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async text => {
        window.manatecaTestInvitation = text
      } })
    })
    if (online) await page.getByRole('button', { name: /^(Crea stanza|Create room)$/ }).click()
    else {
      await page.getByText(/Gioco in rete locale|Local network play/).click()
      await page.getByRole('button', { name: /Crea stanza locale|Create local room/ }).click()
    }
    await page.getByLabel(/Posti totali|Total seats/).selectOption('4')
    await page.getByLabel(/^Bot/).selectOption('2')
    const openRoom = page.getByRole('button', { name: /Apri stanza (privata|locale)|Open (private|local) room/ })
    assert.equal(await openRoom.isEnabled(), false)
    await page.getByLabel(/Mazzo per la stanza|Room deck/).selectOption(hostDeckId)
    if (invalidHostDeck) {
      await openRoom.click()
      const error = page.getByRole('alert').filter({ hasText: hostFixture.name })
      await error.waitFor({ timeout: 180000 })
      assert.equal(await page.getByTestId('commander-private-room').count(), 0)
      assert.equal(sampleDeck, undefined, 'Rejected deck never reached the XMage seat')
      console.log('PASS explicit invalid deck error in ManaTeca:', await error.innerText())
      break verify
    }
    await openRoom.click()
    await page.getByRole('button', { name: /Copia invito privato|Copy private invitation/ }).click({ timeout: 180000 })
    const code = await page.evaluate(() => window.manatecaTestInvitation)
    assert.ok((online ? /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/.test(code ?? '') : code?.startsWith('manateca-xmage-1.')) && sampleDeck)
    assert.equal(sampleDeck.name, hostFixture.name)
    assert.equal(sampleDeck.commanders[0].cardName, hostFixture.commander)
    assert.equal(sampleDeck.cards.find(card => card.cardName === hostFixture.land)?.amount, 99)
    if (online) assert.equal(await page.getByLabel(/Codice online|Online code/).inputValue(), code)
    assert.equal(await page.locator('.duel-room-seat').count(), 4)
    assert.ok(await page.locator('.duel-room-seat.empty').count() >= 1)
    await page.screenshot({ path: join(root, 'room-open-seats.png') })
    if (online && process.env.MANATECA_DUELS_SCREENSHOT_DIR) {
      const screenshots = process.env.MANATECA_DUELS_SCREENSHOT_DIR
      mkdirSync(screenshots, { recursive: true })
      await page.screenshot({ path: join(screenshots, 'lobby-codice-online.png') })
    }
    if (!online) {
      const lanCode = await page.getByLabel(/^(Codice LAN|LAN code)\s*$/).inputValue()
      assert.match(lanCode, /^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){2}$/)
      await page.getByRole('button', { name: /Copia codice LAN|Copy LAN code/ }).click()
      assert.equal(await page.evaluate(() => window.manatecaTestInvitation), lanCode)
      const inviteBytes = Buffer.from(code.split('.')[1], 'base64url')
      const ip = JSON.parse(inviteBytes).address.split(':')[0]
      assert.deepEqual(await findTestRoom(lanCode, ip), inviteBytes)
      console.log('PASS automatic LAN interface selection and encrypted UDP invitation on its private IPv4')
    }
    const guest = online
      ? await openRelayTestGuest(code, process.env.MANATECA_TEST_RELAY_URL ??
        'wss://manateca-duels.manateca.workers.dev/v1/duels',
        playwrightPath, origin, xmagePorts[0], xmagePorts[2])
      : await openTestGuest(code, playwrightPath, origin, xmagePorts[0], xmagePorts[2])
    try {
      const entry = (cardName, amount) => ({ cardName, amount, setCode: '', cardNumber: '' })
      const guestCommander = entry(guestFixture.commander, 1)
      const guestDeck = {
        name: guestFixture.name, commanders: [guestCommander], sideboard: [],
        cards: [guestCommander, entry(guestFixture.land, 99)],
      }
      assert.ok(!(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('list_decks')))
        .some(deck => deck.name === guestFixture.name))
      await guest.send('joinTable', {
        tableId: guest.invite.table_id, password: guest.invite.password, deck: guestDeck,
        playerName: 'TestOspite', playerType: 'HUMAN',
      })
      const absent = ['Jace, Multiverse Architect', 'Sanctum Lurker']
      const deckReport = await guest.send('cardPrintings', { names: absent, limit: 1 })
      assert.equal(deckReport.ready, true)
      assert.deepEqual(deckReport.results.filter(card => !card.printings.length).map(card => card.name).sort(), absent)
      console.log('PASS both requested unimplemented cards identified by the real XMage catalog')
      const format = await guest.send('validateDeckFormat', {
        deck: { ...sampleDeck, cards: [] }, deckType: 'Variant Magic - Commander', gameType: 'Commander Free For All',
      })
      assert.ok(format.ready && format.supported && !format.valid && format.errors.length > 0)
      console.log('PASS the real Commander validator rejected a deck with an empty main list')
      const startMatch = page.getByRole('button', { name: /Inizia partita|Start match/ })
      await page.locator('.duel-room-seats li').filter({ hasText: 'TestOspite' }).waitFor()
      assert.equal(await startMatch.isEnabled(), false)
      const table = await waitFor('guest sees room seats', () => guest.events
        .filter(event => event.type === 'lobby').flatMap(event => event.tables ?? [])
        .find(table => table.tableId === guest.invite.table_id && table.seats?.some(seat => seat.playerName === 'TestOspite')))
      const seat = table.seats.find(seat => seat.playerName === 'TestOspite')
      const chatId = await guest.send('getTableChatId', { tableId: guest.invite.table_id })
      await guest.send('joinChat', { chatId })
      await guest.send('sendChatMessage', { chatId, text: 'MT-DUELS-SEAT:' + (seat.playerId || seat.seatIndex) + ':grove:nebula:Mazzo%20ospite:1' })
      await guest.send('sendChatMessage', { chatId, text: 'Collaudo chat locale' })
      await page.getByText('Collaudo chat locale', { exact: false }).waitFor()
      const guestSeat = page.locator('.duel-room-seat').filter({ hasText: 'TestOspite' })
      await guestSeat.getByText('Mazzo ospite').waitFor().catch(error => {
        console.log('Guest appearance event:', lastSeatMessage)
        throw error
      })
      assert.equal(await guestSeat.locator('[data-field-mat="grove"], [data-sleeve-id="nebula"]').count(), 2)
      await page.screenshot({ path: join(root, 'room-chat.png') })
      await page.getByRole('button', { name: /^(Pronto|Ready)$/ }).click()
      assert.equal(await startMatch.isEnabled(), false)
      await guest.send('sendChatMessage', { chatId, text: 'MT-DUELS-READY:' + (seat.playerId || seat.seatIndex) + ':1' })
      await waitFor('host start enabled only when everyone is ready', () => startMatch.isEnabled())
      console.log('PASS private chat and readiness gate for the two validated decks')
      await startMatch.click()
      const startEvent = await waitFor('guest receives the real table start', () =>
        guest.events.find(event => event.method === 'START_GAME'), 18000)
      await guest.send('joinGame', { gameId: startEvent.objectId ?? startEvent.data?.gameId })
      await page.locator('.mana-nexus .game').waitFor({ timeout: 18000 })
      await waitFor('XMage public commander zones for both personal lists', () => guest.events.some(event => {
        const game = event.data?.gameView ?? event.data
        if (!Array.isArray(game?.players)) return false
        const guestPlayer = game.players.find(player => player.name === 'TestOspite')
        return JSON.stringify(guestPlayer?.commandList ?? []).includes(guestFixture.commander)
          && game.players.some(player => JSON.stringify(player.commandList ?? []).includes(hostFixture.commander))
      }), 18000)
      console.log('PASS XMage command zones:', hostFixture.commander, '/', guestFixture.commander)
      function hasOpeningHand(event, fixture) {
        const game = event.data?.gameView ?? event.data
        if (!Array.isArray(game?.players)) return false
        const player = game.players.find(player => player.controlled)
        const hand = Object.values(game.myHand ?? {})
        return player?.libraryCount === 92 && hand.length === 7
          && hand.every(card => card.name === fixture.land)
      }
      const targetId = event => {
        const targets = event.data?.targets ?? event.data?.options?.possibleTargets
        if (!targets) return undefined
        return Array.isArray(targets) ? (targets[0]?.id ?? targets[0]) : Object.keys(targets)[0]
      }
      const startPrompt = event => event.method === 'GAME_TARGET'
        && /starting player|who (?:goes|will go) first|choose.*start/i.test(event.data?.message ?? '')
        && targetId(event)
      const prompt = inbound.find(startPrompt) ?? guest.events.find(startPrompt)
      if (prompt && guest.events.includes(prompt)) {
        await guest.send('sendPlayerUUID', { value: targetId(prompt), gameId: prompt.objectId ?? prompt.data.gameId })
      } else if (prompt) {
        await page.locator(`[data-player-anchor="${targetId(prompt)}"]`).first().click()
      }
      await waitFor('XMage host and guest library counts and private opening hands', () =>
        inbound.some(event => hasOpeningHand(event, hostFixture))
        && guest.events.some(event => hasOpeningHand(event, guestFixture)), 18000)
      console.log('PASS both XMage libraries hold 92 cards after drawing seven lands from their own list')
      await waitFor('guest receives its own game view', () => guest.events.find(event => {
        const game = event.data?.gameView ?? event.data
        return game?.players?.length === 4 && game.players.some(player => player.controlled && player.name === 'TestOspite')
          && !game.players.find(player => !player.controlled)?.topCard && !Object.keys(game.opponentHands ?? {}).length
      }), 18000)
      console.log('PASS authenticated ' + (online ? 'relay' : 'LAN-address') + ' transport, real two-human room, seats and guest-private view (one PC)')
      if (process.env.MANATECA_DUELS_SCREENSHOT_DIR) {
        const screenshots = process.env.MANATECA_DUELS_SCREENSHOT_DIR
        mkdirSync(screenshots, { recursive: true })
        await page.screenshot({ path: join(screenshots, online ? 'duelli-online.png' : 'duelli-lan.png') })
      }
      if (!online && process.env.MANATECA_DUELS_LAN_CORE_ONLY !== '1') {
      await page.locator('.mana-seat-dock .mana-library-stack .stack-back-img').waitFor()
      await page.locator('.player-info-bar .duel-portrait, .player-info-bar .duel-avatar-image').first().waitFor()
      assert.match(await page.locator('.player-info-bar .duel-portrait').first().evaluate(element => getComputedStyle(element).backgroundImage), /portraits/)
      await page.locator('.phase-dial [aria-current="step"] svg').first().waitFor()
      const preferences = page.locator('.nexus-table-preferences')
      await preferences.locator('summary').click()
      await page.getByLabel(/Dorso del grimorio|Library sleeve/).selectOption('midnight')
      await page.locator('.mana-library-stack [data-sleeve-id="midnight"]').waitFor()
      await preferences.getByLabel(/Importa dorso|Import sleeve/).setInputFiles('src/pages/duels/xmage/nexus/portraits.webp')
      await page.locator('.mana-library-stack [data-sleeve-id="custom"]').waitFor()
      await preferences.locator('summary').click()
      await page.screenshot({ path: join(root, 'battlefield-controls.png') })
      }
      await leave.click()
      await page.getByRole('button', { name: /Chiudi stanza per tutti|Close room for everyone/ }).waitFor()
      await guest.send('ping')
      assert.ok(!(await portsClosed()))
      console.log('PASS host leaves the table while the guest keeps its connection')
      if (online) console.log('Measured relay guest traffic:', JSON.stringify(guest.traffic))
      await page.getByRole('button', { name: /Chiudi stanza per tutti|Close room for everyone/ }).click()
      await waitFor('closed XMage service', portsClosed, 12000)
      assert.deepEqual(errors, [])
      if (!online && process.env.MANATECA_DUELS_LAN_CORE_ONLY !== '1') {
      await nav.filter({ hasText: /Mazzi|Decks/i }).click()
      await page.locator('[data-deck-tile]').first().click()
      await page.getByRole('button', { name: 'Salva mazzo', exact: true }).first().waitFor()
      await page.screenshot({ path: join(root, 'deck-actions.png') })
      await page.getByRole('button', { name: /Verifica per Duelli|Verify for Duels/ }).click()
      const validation = page.getByRole('dialog', { name: /Verifica per Duelli|Verify for Duels/ })
      const details = validation.locator('li').first().or(validation.getByText(/Mazzo compatibile|Deck is valid/))
      await details.waitFor({ timeout: 180000 })
      assert.equal(await validation.getByRole('alert').count(), 0)
      await page.screenshot({ path: join(root, 'deck-verification.png') })
      console.log('PASS deck verification reached the real engine from the Decks page')
      await validation.press('Escape')
      await waitFor('closed deck validation service', portsClosed, 12000)
      assert.deepEqual(errors, [])
      }
    } finally {
      guest.close()
    }
  } else {
  const stages = new Set()
  const stageTimes = new Map()
  const started = Date.now()
  const stageTimer = setInterval(() => {
    void page.locator('[data-xmage-phase]').first().getAttribute('data-xmage-phase', { timeout: 350 })
      .then(stage => {
        if (!stage || stages.has(stage)) return
        stages.add(stage)
        stageTimes.set(stage, Date.now() - started)
      }).catch(() => {})
  }, 500)
  if (visualOnly) await page.setViewportSize({ width: 1920, height: 1080 })
  if (priorityOnly) await page.setViewportSize({ width: 1600, height: 900 })
  await button.click()
  const currentLobby = page.getByTestId('commander-private-room')
  await currentLobby.waitFor({ timeout: 180_000 })
  if (ornateTest) {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.screenshot({ path: join(root, 'ornate-lobby.png') })
  }
  await currentLobby.getByRole('button', { name: /^(Pronto|Ready)$/ }).click()
  await currentLobby.getByRole('button', { name: /Inizia partita|Start match/ }).click()
  const battlefield = page.locator('.mana-nexus .game')
  try {
    await battlefield.or(page.locator('.nexus-experimental form [role=alert]')).first().waitFor({ timeout: 21 * 60_000 })
    assert.equal(await battlefield.count(), 1)
  } catch (error) {
    console.error('Nexus startup:', (await page.locator('.nexus-experimental').innerText({ timeout: 2000 }).catch(() => '')).slice(0, 650), errors)
    throw error
  } finally {
    clearInterval(stageTimer)
  }
  if (!existingRuntime) assert.ok(stages.has('extracting'))
  assert.ok(stages.has('parallel_catalog') || (stages.has('server_catalog') && stages.has('proxy_catalog')))
  const profile = join(root, 'xmage-test')
  const engine = readdirSync(profile).find(name => /^v071-[0-9a-f]{16}$/.test(name))
  assert.ok(engine && existsSync(join(profile, engine, 'jre/bin/java.exe')))
  assert.ok(xmagePorts.length === (await Promise.all(xmagePorts.map(tcpOpen))).filter(Boolean).length)
  console.log('PASS packaged runtime extraction, catalog progress and authenticated automatic startup')
  console.log(`Time from Start to battlefield: ${((Date.now() - started) / 1000).toFixed(1)}s (${existingRuntime ? 'existing runtime' : 'first extraction'})`)
  console.log('Phase start times in milliseconds:', Object.fromEntries(stageTimes))
  const startupLog = join(root, 'xmage-test/startup.log')
  if (existsSync(startupLog)) console.log(readFileSync(startupLog, 'utf8').trim())
  const opening = await waitFor('four actual XMage seats', () => inbound.find(event => {
    const game = event.data?.gameView ?? event.data
    return game?.players?.length === 4 && game.players.filter(player => player.controlled).length === 1
  }))
  const view = opening.data?.gameView ?? opening.data
  assert.equal(view.players.filter(player => player.name.startsWith('Bot ')).length, 3)
  assert.ok(view.players.filter(player => !player.controlled).every(player => player.topCard == null))
  assert.equal(Object.keys(view.opponentHands ?? {}).length, 0)
  console.log('PASS real Commander, one local human and three bots, hidden opposing cards')
  const keep = battlefield.getByRole('button', { name: /tieni.*mano|keep.*hand/i })
  if (priorityOnly) {
    await keep.first().click({ timeout: 25000 })
    const action = battlefield.locator('.phase-dial-core .big-action-btn.interactive')
    await waitFor('localized central priority button', async () => {
      if (!await action.isVisible()) return false
      if (/cedi priorità|pass priority/i.test(await action.innerText())) return true
      if (/risolvi|resolve/i.test(await action.innerText())) await action.click()
      return false
    }, 40000)
    await page.screenshot({ path: join(root, 'battlefield-priority.png') })
    const count = commands.filter(command => command === 'sendPlayerBoolean').length
    await action.click()
    await waitFor('priority sent to engine', () => commands.filter(command => command === 'sendPlayerBoolean').length > count)
    await leave.click()
    await button.waitFor()
    await waitFor('XMage shutdown', portsClosed, 12000)
    console.log('PASS highlighted phase, localized central priority button and actual pass')
  } else if (upgrade) {
    assert.equal(view.players.find(player => player.controlled)?.name, 'ManaTecaTest')
    await keep.first().waitFor({ timeout: 25000 })
    const appearance = page.getByText(/^(Sfondo e musica|Playmat and music)$/)
    await appearance.click()
    if (preferencesTest) {
      await battlefield.locator('[data-field-slot="0"] .duel-avatar-image').first().waitFor()
      const zoom = page.getByLabel(/Scala del tappetino|Playmat scale/)
      await zoom.press('End')
      const field = battlefield.locator('[data-field-slot="0"]').first()
      assert.equal(await field.evaluate(element => element.style.getPropertyValue('--mana-field-zoom')), '1.8')
      console.log('PASS imported local avatar and independent battlefield zoom in native UI')
    }
    const sleeve = page.getByLabel(/Dorso del grimorio|Library sleeve/)
    await sleeve.selectOption('midnight')
    await battlefield.getByTestId('pile-card-library').locator('[data-sleeve-id=midnight]').first().waitFor()
    await appearance.click()
    console.log('PASS selected sleeve applied to the library back')
    if (!reconnectOnly) {
      await battlefield.getByTestId('mulligan-concede').click()
      await page.getByTestId('confirm-modal-ok').click()
      const result = page.getByTestId('manateca-match-outcome')
      await result.getByRole('status').filter({ hasText: /concess|conced/i }).waitFor({ timeout: 20000 })
      assert.ok(commands.includes('sendPlayerAction'))
      console.log('PASS real opening-hand concession, with conclusion and no infinite loading')
      const from = inbound.length
      const serverLog = join(root, 'xmage-test/server.log')
      const proxyLog = join(root, 'xmage-test/proxy.log')
      const starts = [serverLog, proxyLog].map(file => readFileSync(file, 'utf8').slice(0, 180))
      const restartedAt = Date.now()
      await result.getByRole('button', { name: /Nuova partita|New match/ }).click()
      await battlefield.waitFor({ timeout: 180000 })
      await waitFor('restarted Commander', () => inbound.slice(from).some(event => {
        const game = event.data?.gameView ?? event.data
        return event.method === 'GAME_INIT' && game?.players?.some(player => player.controlled && player.name === 'ManaTecaTest')
      }), 180000)
      assert.deepEqual([serverLog, proxyLog].map(file => readFileSync(file, 'utf8').slice(0, 180)), starts)
      console.log('PASS new real match without restarting the JVMs', Date.now() - restartedAt, 'ms')
    }
    const socketCount = await page.evaluate(() => {
      const { count, current } = window.manatecaSocketTest
      if (current?.readyState !== WebSocket.OPEN) throw Error('Real XMage socket unavailable')
      current.close(4001, 'Isolated reconnect test')
      return count
    })
    await waitFor('new WebSocket after interruption', () => page.evaluate(count =>
      window.manatecaSocketTest.count > count && window.manatecaSocketTest.current?.readyState === WebSocket.OPEN, socketCount), 20000)
    await battlefield.waitFor({ timeout: 20000 })
    console.log('PASS real WebSocket interruption and automatic return to the game')
    await leave.click()
    await button.waitFor()
    await waitFor('XMage shutdown', portsClosed, 12000)
    assert.equal(await playerField.inputValue(), 'ManaTecaTest')
    await page.reload()
    await nav.filter({ hasText: /Duelli|Duels/i }).click()
    await playerField.waitFor()
    assert.equal(await playerField.inputValue(), 'ManaTecaTest')
    assert.ok(await savedDeck.locator('option').count() > 1)
    await nav.filter({ hasText: /Inventario|Inventory/i }).click()
    await page.locator('main[data-workspace=inventory]').getByText(/Catalogazione|Cataloging/).first().waitFor()
    assert.deepEqual(await inventorySummary(), inventoryBefore)
    assert.deepEqual(errors, [])
    console.log('PASS return to Duels, persistent nickname, inventory navigation and closed ports')
  } else if (visualOnly) {
    const hand = battlefield.getByTestId('hand-bar')
    const imagesLoaded = () => hand.locator('.hand-card img').evaluateAll(images =>
      images.length === 7 && images.every(image => image.complete && image.naturalWidth >= 200))
    await keep.first().waitFor({ timeout: 25000 })
    if (!responsiveTest) await waitFor('seven real Scryfall artworks', imagesLoaded, 45000)
    const requestedViewports = [[1366, 768], [1600, 900], [1920, 1080], [2560, 1440]]
    const viewports = ornateTest ? requestedViewports : responsiveTest ? [[1280, 720], ...requestedViewports, [1024, 576]]
      : [[1920, 1080], [1600, 900]]
    for (const [width, height] of viewports) {
      await page.setViewportSize({ width, height })
      await delay(650)
      const cards = await hand.locator('.hand-card').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()))
      const bar = await battlefield.getByTestId('mulligan-bar').boundingBox()
      assert.equal(cards.length, 7)
      assert.ok(cards.every((card, index) => card.width >= (width < 1200 ? 48 : 65) && card.y >= bar.y + bar.height - 1 && card.bottom <= height &&
        (index === 0 || cards[index - 1].right <= card.left + 1)), JSON.stringify({ width, height, bar, cards }))
      assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true)
      if (restyle || responsiveTest) {
        const dock = await battlefield.locator('.mana-seat-dock').boundingBox()
        const priority = await battlefield.getByTestId('game-dock').boundingBox()
        assert.ok(dock && priority && cards.every(card => card.left >= dock.x + dock.width - 1 && card.right <= priority.x + 1),
          JSON.stringify({ dock, priority, cards }))
        const arena = battlefield.getByTestId('arena-board')
        const fields = await arena.locator('[data-field-slot]').evaluateAll(nodes => nodes.map(node => [node.dataset.fieldSlot, getComputedStyle(node, '::before').backgroundImage]))
        assert.equal(new Set(fields.map(([slot]) => slot)).size, 4)
        if (!ornateTest) assert.equal(new Set(fields.map(([, image]) => image)).size, 4)
        assert.ok(fields.every(([, image]) => image.includes('.webp')))
        if (ornateTest) {
          const players = arena.locator('.arena-opp-cell .player-info-bar, .mana-seat-dock .player-info-bar')
          assert.equal(await players.count(), 4)
          const layouts = await players.evaluateAll(nodes => nodes.map(node => {
            const box = selector => node.querySelector(selector).getBoundingClientRect()
            const avatar = box('.player-avatar')
            const name = box('.player-name')
            const heart = box('.mana-life-heart')
            const life = box('.life-value')
            return { avatar: avatar.width, name: name.width, heart: heart.width,
              avatarLeftOfName: avatar.right <= name.left + 1,
              heartLeftOfLife: heart.right <= life.left + 1 }
          }))
          assert.ok(layouts.every(p => p.avatar >= 29 && p.name >= 26 && p.heart >= 9 &&
            p.avatarLeftOfName && p.heartLeftOfLife), JSON.stringify({ width, layouts }))
          const frames = await arena.locator('.arena-opp-cell > .board-zone').or(arena.locator(':scope > .zone-bottom')).evaluateAll(nodes =>
            nodes.map(node => {
              const style = getComputedStyle(node, '::after')
              return { visible: style.content !== 'none' && style.display !== 'none', border: style.borderImageSource !== 'none' }
            }))
          assert.equal(frames.length, 4)
          assert.ok(frames.every(frame => frame.visible && frame.border), JSON.stringify({ width, frames }))
        }
        if (restyle) {
          await arena.locator('[data-testid^=seat-focus-]').first().click()
          await arena.locator('.seat-focus-on').waitFor()
          assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true)
          await page.screenshot({ path: join(root, `focus-${width}.png`) })
          await arena.getByTestId('seat-focus-all').click()
          await delay(350)
        }
      }
      await page.screenshot({ path: join(root, `opening-${width}.png`) })
      console.log(`PASS seven readable cards, separate mulligan controls and no page scrolling at ${width}x${height}`)
    }
    if (restyle) {
      const arena = battlefield.getByTestId('arena-board')
      assert.equal(await arena.locator('[data-role=opponent]').count(), 3)
      await hand.locator('.hand-card').last().hover()
      await battlefield.locator('.floating-card-preview').first().waitFor()
      await page.mouse.move(205, 50)
      const focus = arena.locator('[data-testid^=seat-focus-]').first()
      await focus.click()
      await arena.locator('.seat-focus-on').waitFor()
      await arena.getByTestId('seat-focus-all').click()
      assert.equal(await arena.locator('.seat-focus-on').count(), 0)
      const dock = arena.locator('.mana-seat-dock')
      for (const zone of ['library', 'graveyard', 'exile']) {
        await dock.getByTestId(`pile-card-${zone}`).click()
        const close = page.locator('.mana-nexus .pile-overlay-close').first()
        await close.waitFor()
        await close.click()
      }
      const preferences = page.locator('.nexus-table-preferences')
      await preferences.locator('summary').click()
      const mat = preferences.getByLabel(/^(Sfondo|Playmat)$/)
      await mat.selectOption('library')
      const own = arena.locator('[data-field-slot="0"]')
      const opponent = arena.locator('[data-field-slot="1"]')
      const background = locator => locator.evaluate(el => getComputedStyle(el, '::before').backgroundImage)
      const other = await background(opponent)
      assert.match(await background(own), /shadow-library/)
      await mat.selectOption('original')
      assert.equal(await own.evaluate(el => getComputedStyle(el, '::before').content), 'none')
      assert.equal(await background(opponent), other)
      const illustration = 'src/pages/duels/xmage/nexus/playmats/astral-ruins.webp'
      await preferences.getByLabel(/Importa sfondo|Import playmat/).setInputFiles(illustration)
      await own.and(arena.locator('[data-field-mat="custom"]')).waitFor()
      assert.match(await background(own), /data:image/)
      await preferences.getByLabel(/Campo da personalizzare|Battlefield to customize/).selectOption('1')
      await mat.selectOption('grove')
      assert.match(await background(opponent), /waterfall-grove/)
      assert.match(await background(own), /data:image/)
      await mat.selectOption('library')
      await preferences.getByLabel(/Campo da personalizzare|Battlefield to customize/).selectOption('0')
      await preferences.getByLabel(/Importa dorso|Import sleeve/).setInputFiles(illustration)
      await dock.getByTestId('pile-card-library').locator('[data-sleeve-id=custom]').waitFor()
      await preferences.getByRole('button', { name: /Ripristina dorso|Reset sleeve/ }).click()
      await mat.selectOption('ruins')
      await preferences.getByLabel(/Aggiungi file alla playlist|Add files to playlist/).setInputFiles([
        'public/audio/tracks/elf_adventure.ogg', 'public/audio/tracks/dungeon_qetzyl.ogg',
      ])
      await preferences.getByRole('option', { name: 'dungeon_qetzyl.ogg' }).waitFor({ state: 'attached' })
      await preferences.getByLabel(/Silenzia musica|Mute music/).check()
      const audio = preferences.locator('audio')
      await audio.evaluate(element => element.play())
      assert.equal(await audio.evaluate(element => !element.paused && element.muted), true)
      await audio.evaluate(element => element.pause())
      await preferences.locator('summary').click()
      console.log('PASS focus/overview, zoom preview, clickable piles, preset/reset, local playmat and sleeve, playlist playback')
    } else {
    await keep.first().click()
    await waitFor('keep sent', () => commands.includes('sendPlayerBoolean'))
    await waitFor('unclipped active hand', async () => await hand.isVisible() && await hand.locator('.hand-card').evaluateAll(cards =>
      cards.length > 0 && cards.every(card => card.getBoundingClientRect().bottom <= innerHeight)), 10000)
    if (ornateTest) {
      await page.setViewportSize({ width: 1600, height: 900 })
      const arena = battlefield.getByTestId('arena-board')
      await arena.locator('[data-testid^=seat-focus-]').first().click()
      await arena.locator('.seat-focus-on').waitFor()
      await arena.getByTestId('seat-focus-all').click()
      for (const zone of ['library', 'graveyard', 'exile']) {
        await arena.locator('.mana-seat-dock').getByTestId('pile-card-' + zone).click()
        const close = page.locator('.mana-nexus .pile-overlay-close').first()
        await close.waitFor()
        await close.click()
      }
      const action = battlefield.locator('.phase-dial-core .big-action-btn')
      await waitFor('enabled priority', () => action.isEnabled(), 25000)
      await page.mouse.move(2, 2)
      await page.screenshot({ path: join(root, 'active-hand.png') })
      const previousPasses = commands.filter(command => command === 'sendPlayerBoolean').length
      await action.click()
      await waitFor('priority reached engine', () => commands.filter(command => command === 'sendPlayerBoolean').length > previousPasses)
      console.log('PASS ornate frames and four life panels, battlefield focus, three zone dialogs and live priority')
    } else {
    await page.screenshot({ path: join(root, 'active-hand.png') })
    }
    if (!responsiveTest) await waitFor('artwork bytes stored', () => page.evaluate(async () => (await (await caches.open('manateca-duels-artwork-v2')).keys()).length >= 4), 12000)
    await leave.click()
    await button.waitFor()
    if (responsiveTest) {
      assert.deepEqual(errors, [])
      console.log('PASS active hand and return from the Battlefield')
    } else {
    offlineArtwork = true
    await page.reload()
    await nav.filter({ hasText: /Duelli|Duels/i }).click()
    const restarted = Date.now()
    await button.click()
    await keep.first().waitFor({ timeout: 180000 })
    await waitFor('all seven card images after reload without Scryfall', imagesLoaded, 15000)
    console.log(`PASS offline cached images after WebView reload; warm restart ${((Date.now() - restarted) / 1000).toFixed(1)}s`)
    await leave.click()
    await button.waitFor()
    await waitFor('all four XMage ports closed', async () =>
      (await Promise.all(xmagePorts.map(tcpOpen))).every(open => !open), 8000)
    assert.deepEqual(errors, [])
    }
    }
  }
  if (!upgrade && (!visualOnly || restyle)) {
  await keep.first().click()
  await waitFor('keep sent', () => commands.includes('sendPlayerBoolean'))
  console.log('PASS opening hand kept through Nexus UI')
  const failures = []
  const check = async (name, work) => {
    try { await work(); console.log('PASS', name) }
    catch (error) { failures.push(name); console.error(name, error.message) }
  }
  const action = battlefield.locator('.big-action-btn.interactive').first()
  const values = value => Object.values(value ?? {})
  const local = game => game?.players?.find(player => player.controlled)
  const gameViews = () => inbound.map(event => event.data?.gameView ?? event.data).filter(game => game?.players)
  const goblinNames = ['Raging Goblin', 'Goblin Guide']
  const advanceUntil = async (name, check, ms = 25_000) => {
    await waitFor(name, async () => {
      if (await check()) return true
      const revealClose = page.locator('.mana-nexus .pile-overlay-close').first()
      if (await revealClose.isVisible()) await revealClose.press('Enter')
      else if (await action.isVisible()) await action.click({ timeout: 1800 }).catch(() => {})
      return false
    }, ms)
  }
  await check('priority and casting flow', async () => {
    const fallback = page.getByText(/Si è verificato un errore imprevisto nella scheda attiva/)
    await action.or(fallback).first().waitFor({ timeout: 25_000 })
    assert.equal(await fallback.count(), 0)
    const priorityCount = commands.filter(command => command === 'sendPlayerBoolean').length
    await battlefield.locator('.game-body').click({ position: { x: 8, y: 8 } })
    await page.keyboard.press('Space')
    await waitFor('keyboard priority', () => commands.filter(command => command === 'sendPlayerBoolean').length > priorityCount)
    console.log('PASS Space shortcut sent priority to XMage')
    await battlefield.getByTestId('pass-split-toggle').click()
    await battlefield.getByTestId('pass-menu').waitFor()
    await battlefield.getByTestId('skip-nextMain').click()
    await waitFor('quick pass menu', () => commands.includes('sendPlayerAction'))
    console.log('PASS quick priority action via Nexus PassMenu')
    const land = battlefield.locator('.hand-card.playable[data-card-name="Mountain"]').first()
    await advanceUntil('playable land in the human turn', () => land.isVisible())
    await land.press('Enter')
    await waitFor('land on battlefield', () => gameViews().some(game => values(local(game)?.battlefield).some(card => card.name === 'Mountain')))
    console.log('PASS played a land in the native battlefield')
    const cast = battlefield.locator('.hand-card.playable[data-card-name="Goblin Guide"]').first()
    const pay = battlefield.locator('.card-slot:not(.hand-card):is(.targetable,.playable)[data-card-name="Mountain"][data-tapped="0"]').first()
    const choice = await waitFor('playable spell or mana ability', async () => await cast.isVisible() ? 'cast' : await pay.isVisible() ? 'pay' : null, 8000)
    if (choice === 'pay') await pay.click()
    await cast.press('Enter')
    const castOnStack = () => gameViews().some(game => values(game.stack).some(card => goblinNames.includes(card.name)))
    const target = await waitFor('mana prompt or cast on stack', async () => castOnStack() ? 'stack' : await pay.isVisible() ? 'mana' : null, 8000)
    if (target === 'mana') await pay.click()
    await waitFor('cast shown on the real stack', castOnStack)
    if (restyle) {
      const stack = battlefield.getByTestId('stack-deck')
      await stack.getByTestId('stack-deck-toggle').click()
      await stack.getByTestId('stack-timeline').waitFor()
      await stack.getByTestId('stack-deck-toggle').click()
      await stack.getByTestId('stack-deck-top').waitFor()
      console.log('PASS compact stack expanded and collapsed during real priority')
    }
    console.log('PASS cast a creature and received it on the XMage stack')
    await advanceUntil('creature resolved on the battlefield', () => gameViews().some(game => values(local(game)?.battlefield).some(card => goblinNames.includes(card.name))))
    if (process.env.MANATECA_DUELS_SCREENSHOT_DIR) {
      const folder = process.env.MANATECA_DUELS_SCREENSHOT_DIR
      mkdirSync(folder, { recursive: true })
      for (const [width, height] of [[1024, 576], [1600, 900], [1920, 1080]]) {
        await page.setViewportSize({ width, height })
        const bounds = await battlefield.getByTestId('game-dock').boundingBox()
        assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= height + 1)
        assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true)
        await page.screenshot({ path: join(folder, `battlefield-in-partita-${width}.png`) })
      }
      await page.setViewportSize({ width: 1280, height: 800 })
    }
  })
  if (!restyle) await check('attack declaration', async () => {
    const attacker = battlefield.locator('.card-slot:not(.hand-card)[data-card-name="Goblin Guide"]').first()
    const confirm = battlefield.getByRole('button', { name: /conferma.*attacc|confirm.*attack/i }).first()
    await advanceUntil('attacker choice', () => confirm.isVisible())
    const attackerId = await attacker.getAttribute('data-card-id')
    await attacker.press('Enter')
    const defender = battlefield.locator('.player-info-bar.targetable').first()
    await defender.waitFor()
    await defender.press('Enter')
    await advanceUntil('XMage combat group for Goblin Guide', () => gameViews().some(game =>
      values(game.combat).some(group => values(group.attackers).some(card => (card.id ?? card) === attackerId))))
    console.log('PASS XMage accepted the attacker and defender')
    const reveal = page.locator('.mana-nexus .pile-overlay-header').filter({ hasText: /Goblin Guide/i }).first()
    await advanceUntil('Goblin Guide reveals the defending player’s top card', () => reveal.isVisible(), 12_000)
    await page.locator('.mana-nexus .pile-overlay-close').first().press('Enter')
    console.log('PASS triggered ability displayed the revealed card')
  })
  if (!restyle) await check('respond with an instant on the shared stack', async () => {
    const land = battlefield.locator('.hand-card.playable[data-card-name="Mountain"]').first()
    await advanceUntil('next human land drop', () => land.isVisible(), 40_000)
    await land.press('Enter')
    await waitFor('two Mountains', () => values(local(gameViews().at(-1))?.battlefield).filter(card => card.name === 'Mountain').length >= 2)
    const card = battlefield.locator('.hand-card.playable[data-card-name="Shock"]').first()
    const playerTarget = battlefield.locator('.player-info-bar.targetable').first()
    const mana = battlefield.locator('.card-slot:not(.hand-card):is(.targetable,.playable)[data-card-name="Mountain"][data-tapped="0"]').first()
    let earlierId
    await advanceUntil('opponent stack item and playable Shock', async () => {
      const game = gameViews().at(-1)
      if (!game || (game.activePlayerId ?? game.activePlayer) === local(game)?.playerId || !await card.isVisible()) return false
      earlierId = Object.keys(game.stack ?? {}).at(-1)
      return Boolean(earlierId)
    }, 40_000)
    const manaId = await mana.getAttribute('data-card-id')
    await mana.press('Enter')
    await waitFor('Mountain mana ability resolved', () =>
      values(local(gameViews().at(-1))?.battlefield).some(item => (item.id ?? item.cardId) === manaId && item.tapped))
    await card.waitFor()
    const start = gameViews().length
    const both = () => gameViews().slice(start).some(game =>
      Object.hasOwn(game.stack ?? {}, earlierId) && values(game.stack).some(item => item.name === 'Shock'))
    await card.press('Enter')
    for (let step = 0; step < 5; step++) {
      const prompt = await waitFor('Shock target or payment', async () =>
        await playerTarget.isVisible() ? 'target'
          : await battlefield.locator('.mana-prompt-bar').isVisible() && await mana.isVisible() ? 'mana'
          : both() && await action.isVisible() ? 'cast' : null, 8000)
      if (prompt === 'cast') break
      await (prompt === 'target' ? playerTarget : mana).press('Enter')
      await delay(250)
    }
    assert.ok(both(), 'Shock and the opponent’s item were not observed together')
    console.log('PASS Shock and the opponent item coexisted on the stack')
    await advanceUntil('Shock resolved into the graveyard', () => gameViews().slice(start).some(game =>
      values(local(game)?.graveyard).some(card => card.name === 'Shock')))
    const lifo = gameViews().slice(start).some(game => values(local(game)?.graveyard).some(card => card.name === 'Shock')
      && Object.hasOwn(game.stack ?? {}, earlierId))
    console.log('Strict intermediate LIFO snapshot:', lifo ? 'observed' : 'not observed')
  })
  await check('multiplayer board layout selector', async () => {
    await battlefield.getByTestId('game-menu-btn').first().click()
    await battlefield.getByTestId('game-menu-settings').click()
    const settings = page.getByTestId('settings-modal')
    await settings.getByTestId('settings-nav-board').click()
    await settings.getByTestId('settings-board-tab-layout').click()
    await settings.getByTestId('settings-layout-pod').click()
    const close = page.getByTestId('settings-close')
    if (await close.isVisible()) await close.click()
    await battlefield.getByTestId('pod-board').waitFor()
  })
  await page.screenshot({ path: join(root, 'battlefield.png'), timeout: 5000 })
  await check('automatic Java shutdown and return to Duels setup', async () => {
    await leave.click()
    await button.waitFor()
    assert.equal(await battlefield.count(), 0)
    await waitFor('all four XMage ports closed', async () =>
      (await Promise.all(xmagePorts.map(tcpOpen))).every(open => !open), 8000)
  })
  if (restyle) await check('Commander with one and two bots and persistent playmats', async () => {
    await page.reload()
    await nav.filter({ hasText: /Duelli|Duels/i }).click()
    for (const count of [1, 2]) {
      await page.locator('.local-mode select').selectOption(String(count))
      const from = inbound.length
      await button.click()
      await battlefield.waitFor({ timeout: 180000 })
      await waitFor(`${count} bots seated`, () => inbound.slice(from).some(event => {
        const game = event.data?.gameView ?? event.data
        return game?.players?.length === count + 1 && game.players.filter(player => player.name.startsWith('Bot ')).length === count
      }))
      assert.equal(await battlefield.locator('[data-field-slot="0"]').first().getAttribute('data-field-mat'), 'ruins')
      await leave.click()
      await button.waitFor()
    }
  })
  await nav.filter({ hasText: /Inventario|Inventory/i }).click()
  const inventory = page.locator('main[data-workspace=inventory]')
  await inventory.getByText(/Catalogazione|Cataloging/).first().waitFor()
  assert.equal(await page.locator('.mana-nexus').count(), 0)
  for (const [label, workspace] of [[/Mazzi|Decks/i, 'decks'], [/Scansione|Scan/i, 'scanner'], [/Impostazioni|Settings/i, 'settings']]) {
    await nav.filter({ hasText: label }).click()
    await page.locator(`main[data-workspace=${workspace}] h1`).first().waitFor()
  }
  assert.deepEqual(errors, [])
  console.log('PASS Duels, inventory, decks, scanner and settings navigation with no React errors')
  assert.deepEqual(failures, [])
  }
  }
  }
} catch (error) {
  if (page && !page.isClosed()) {
    console.error('Native DOM:', (await page.locator('main.workspace-main').innerText({ timeout: 2000 }).catch(() => '')).slice(0, 900))
    console.error('Native JS:', errors)
    await page.screenshot({ path: join(root, 'failure.png'), timeout: 3000 }).catch(() => {})
  }
  console.error(error)
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => {})
  for (const { child, exited } of children.reverse()) {
    if (child.exitCode === null) child.kill()
    await Promise.race([exited, delay(3500, undefined, { ref: false })])
  }
  for (const port of ports) {
    let listening = await tcpOpen(port)
    for (let attempt = 0; listening && attempt < 10; attempt++) {
      await delay(300)
      listening = await tcpOpen(port)
    }
    if (listening) {
      console.error('Listener still open:', port)
      process.exitCode = 1
    }
  }
}
